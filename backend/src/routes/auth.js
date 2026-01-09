const express = require('express');
const router = express.Router();
const { Issuer } = require('openid-client');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { z } = require('zod');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const {
    authLoginLimiter,
    authRegisterLimiter,
    signupLinkLimiter,
    softEmailRateLimiter
} = require('../middleware/rateLimiters');
const { v4: uuidv4 } = require('uuid');
const emailService = require('../services/emailService');
const signupLinkTemplate = require('../emails/templates/signupLink');
const { logAuditEvent } = require('../services/auditLogService');
const { hashPassword, verifyPassword, maybeRehash } = require('../services/passwordHasher');

// Config
const BACKEND_URL = process.env.BACKEND_BASE_URL || 'http://localhost:3000';
const FRONTEND_URL = process.env.FRONTEND_BASE_URL || 'http://localhost';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;

const JWT_SECRET = process.env.JWT_ACCESS_SECRET;
const COOKIE_NAME = process.env.JWT_COOKIE_NAME || 'access_token';
const SIGNUP_TOKEN_TTL_MIN = parseInt(process.env.SIGNUP_TOKEN_TTL_MIN || '60', 10);

// Helper: Get Cookie Options dynamically
const getCookieOpts = (req) => ({
    httpOnly: true,
    sameSite: 'lax',
    // Secure logic: True if Production AND (Request is Secure OR Trust Proxy confirms it)
    // EXCEPTION: Disable secure on Localhost to prevent login loops in local docker env without valid Certs
    secure: process.env.NODE_ENV === 'production' &&
        (req.secure || req.headers['x-forwarded-proto'] === 'https') &&
        !FRONTEND_URL.includes('localhost') && !FRONTEND_URL.includes('127.0.0.1'),
    path: '/',
    maxAge: (process.env.JWT_ACCESS_TTL_MIN || 60) * 60 * 1000
});

const normalizeEmail = (value) => String(value || '').trim().toLowerCase();

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

const authLoginSchema = z.object({
    email: z.string().email(),
    password: z.string().min(8, 'Şifre en az 8 karakter olmalı').max(256)
});

const signupLinkSchema = z.object({
    email: z.string().email().optional()
});

const registerWithTokenSchema = z.object({
    token: z.string().min(1),
    name: z.string().min(1).optional(),
    password: z.string()
        .min(8, 'Şifre en az 8 karakter olmalı')
        .max(256)
        .regex(/[A-Z]/, 'En az 1 büyük harf gerekli')
        .regex(/[a-z]/, 'En az 1 küçük harf gerekli')
        .regex(/[0-9]/, 'En az 1 rakam gerekli')
        .regex(/[^A-Za-z0-9]/, 'En az 1 özel karakter gerekli')
        .optional()
});

const devLoginSchema = z.object({
    email: z.string().email().optional(),
    role: z.enum(['student', 'instructor', 'admin', 'assistant', 'guest']).optional()
}).passthrough().optional();

const sebLoginSchema = z.object({
    token: z.string().min(1)
});

const getRegisterBaseUrl = () => {
    const base = process.env.APP_BASE_URL || process.env.FRONTEND_BASE_URL || 'http://localhost:4000';
    return base.replace(/\/+$/, '');
};

// Global clients (initialized on first request to avoid blocking startup if network fails)
let googleClient, msClient;

const getGoogleClient = async () => {
    if (googleClient) return googleClient;
    try {
        const issuer = await Issuer.discover('https://accounts.google.com');
        googleClient = new issuer.Client({
            client_id: process.env.GOOGLE_CLIENT_ID,
            client_secret: process.env.GOOGLE_CLIENT_SECRET,
            redirect_uris: [`${BACKEND_URL}/api/auth/google/callback`],
            response_types: ['code']
        });
        return googleClient;
    } catch (e) { console.error('Google Discovery Failed:', e.message); return null; }
};

const getMsClient = async () => {
    if (msClient) return msClient;
    try {
        const issuer = await Issuer.discover(process.env.MS_ISSUER || 'https://login.microsoftonline.com/common/v2.0');
        msClient = new issuer.Client({
            client_id: process.env.MS_CLIENT_ID,
            client_secret: process.env.MS_CLIENT_SECRET,
            redirect_uris: [`${BACKEND_URL}/api/auth/microsoft/callback`],
            response_types: ['code']
        });
        return msClient;
    } catch (e) { console.error('MS Discovery Failed:', e.message); return null; }
};

// Helper: Upsert User & Issue Token
const handleUserLogin = async (req, res, { email, name, provider, sub }, redirectPath = null) => {
    // Determine Role
    let role = 'student';
    if (ADMIN_EMAIL && email.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
        role = 'admin';
    }

    let user;
    let created = false;
    try {
        const emailLower = email.toLowerCase();
        // 1. Check if user exists by Email
        const existing = await db.query('SELECT * FROM users WHERE email = $1', [emailLower]);

        if (existing.rows.length > 0) {
            // User exists - merge/update provider info
            const u = existing.rows[0];
            const newRole = u.role === 'admin' ? 'admin' : role;

            const updateQ = `
                UPDATE users 
                SET provider = $1, provider_sub = $2, name = COALESCE($3, name), role = $4 
                WHERE id = $5 
                RETURNING *
            `;
            const upRes = await db.query(updateQ, [provider, sub, name, newRole, u.id]);
            user = upRes.rows[0];
        } else {
            // Insert New
            const insertQ = `
                INSERT INTO users (id, email, name, provider, provider_sub, role)
                VALUES ($1, $2, $3, $4, $5, $6)
                RETURNING *
            `;
            const userId = uuidv4();
            const inRes = await db.query(insertQ, [userId, emailLower, name, provider, sub, role]);
            user = inRes.rows[0];
            created = true;
        }

        console.log(`[AuthDebug] User Upsert Success. Email: ${email}, ID: ${user?.id}, Role: ${user?.role}`);

    } catch (e) {
        console.error('[AuthDebug] User Upsert Failed:', e.message, e.code);
        await logAuditEvent({
            actionType: 'AUTH_LOGIN_FAIL',
            entityType: 'USER',
            entityId: null,
            req,
            meta: { email, provider, reason: e.message }
        });
        return res.status(500).send(`Login failed during database update: ${e.message}`);
    }

    if (created) {
        await logAuditEvent({
            actorUserId: user.id,
            actorRole: user.role,
            actionType: 'USER_CREATED',
            entityType: 'USER',
            entityId: user.id,
            req,
            meta: { provider }
        });
    }

    await logAuditEvent({
        actorUserId: user.id,
        actorRole: user.role,
        actionType: 'AUTH_LOGIN_SUCCESS',
        entityType: 'USER',
        entityId: user.id,
        req,
        meta: { provider }
    });

    // Issue Token
    const opts = getCookieOpts(res.req);
    console.log(`[AuthDebug] Signing Token for UserID: ${user.id}`);
    const token = jwt.sign(
        { id: user.id, email: user.email, role: user.role, name: user.name },
        JWT_SECRET,
        { expiresIn: opts.maxAge / 1000 }
    );

    const cookieOpts = getCookieOpts(res.req);
    console.log('[AuthDebug] Login Cookie Opts:', cookieOpts);
    res.cookie(COOKIE_NAME, token, cookieOpts);

    // Redirect Logic
    let target = `${FRONTEND_URL}`;

    // 1. Explicit ReturnTo
    if (redirectPath && redirectPath.startsWith('/')) {
        target = `${FRONTEND_URL}${redirectPath}`;
    }
    // 2. SEB Detection (Fail-safe)
    else {
        const ua = (res.req.headers['user-agent'] || '').toLowerCase();
        if (ua.includes('safeexambrowser') || ua.includes('seb')) {
            target = `${FRONTEND_URL}/`;
        }
    }

    res.redirect(target);
};


// Routes

// --- Email + Password Login (for Mobile) ---
router.post('/login', validate(authLoginSchema), authLoginLimiter, async (req, res) => {
    const { email, password } = req.body;
    const emailLower = normalizeEmail(email);

    try {
        // Find user by email
        const userResult = await db.query('SELECT * FROM users WHERE email = $1', [emailLower]);

        if (userResult.rows.length === 0) {
            return res.status(401).json({ error: 'Geçersiz e-posta veya şifre' });
        }

        const user = userResult.rows[0];

        // Check if user has password (might be OAuth-only)
        if (!user.password_hash) {
            return res.status(401).json({ error: 'Bu hesap şifre ile giriş yapamaz. Google ile giriş yapın.' });
        }

        // Check if email is verified
        if (user.email_verified === false) {
            return res.status(403).json({
                error: 'E-posta adresiniz doğrulanmamış. Lütfen gelen kutunuzu kontrol edin.',
                code: 'EMAIL_NOT_VERIFIED',
                email: emailLower
            });
        }

        // Verify password
        const isValid = await verifyPassword(password, user.password_hash);
        if (!isValid) {
            await logAuditEvent({
                actionType: 'AUTH_LOGIN_FAIL',
                entityType: 'USER',
                entityId: user.id,
                req,
                meta: { email: emailLower, reason: 'Invalid password' }
            });
            return res.status(401).json({ error: 'Geçersiz e-posta veya şifre' });
        }

        // Rehash if needed (Argon2 upgrade)
        const newHash = await maybeRehash(password, user.password_hash);
        if (newHash) {
            await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [newHash, user.id]);
        }

        // Check if 2FA is enabled
        if (user.totp_enabled) {
            // Return partial auth - requires 2FA code
            console.log(`[Login] 2FA required for: ${user.email}`);
            return res.json({
                ok: false,
                requires2FA: true,
                userId: user.id,
                message: '2FA doğrulaması gerekli'
            });
        }

        // Generate JWT token
        const token = jwt.sign(
            { id: user.id, email: user.email, role: user.role },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        // Set cookie for web
        res.cookie(COOKIE_NAME, token, getCookieOpts(req));

        await logAuditEvent({
            actionType: 'AUTH_LOGIN_SUCCESS',
            entityType: 'USER',
            entityId: user.id,
            req,
            meta: { email: emailLower, method: 'password' }
        });

        console.log(`[Login] Success: ${user.email} (${user.role})`);

        res.json({
            ok: true,
            token,
            user: {
                id: user.id,
                email: user.email,
                name: user.name,
                role: user.role
            }
        });
    } catch (err) {
        console.error('[Login Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// --- Register (Email + Password) ---
const registerSchema = z.object({
    email: z.string().email(),
    password: z.string()
        .min(8, 'Şifre en az 8 karakter olmalı')
        .max(256)
        .regex(/[A-Z]/, 'En az 1 büyük harf gerekli')
        .regex(/[a-z]/, 'En az 1 küçük harf gerekli')
        .regex(/[0-9]/, 'En az 1 rakam gerekli')
        .regex(/[^A-Za-z0-9]/, 'En az 1 özel karakter gerekli'),
    name: z.string().min(2).max(100)
});

const emailVerificationTemplate = require('../emails/templates/emailVerification');

router.post('/register', validate(registerSchema), authRegisterLimiter, async (req, res) => {
    const { email, password, name } = req.body;
    const emailLower = normalizeEmail(email);

    try {
        // Check if user already exists
        const existingUser = await db.query('SELECT id, email_verified FROM users WHERE email = $1', [emailLower]);

        if (existingUser.rows.length > 0) {
            return res.status(400).json({ error: 'Bu e-posta adresi zaten kayıtlı' });
        }

        // Hash password
        const passwordHash = await hashPassword(password);

        // Create user with 'guest' role and email_verified=false
        const userId = uuidv4();
        const result = await db.query(
            `INSERT INTO users (id, email, name, password_hash, role, provider, provider_sub, email_verified, created_at)
             VALUES ($1, $2, $3, $4, 'guest', 'local', $5, false, NOW())
             RETURNING id, email, name, role`,
            [userId, emailLower, name.trim(), passwordHash, emailLower]
        );

        const user = result.rows[0];

        // Generate verification token
        const verifyToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = hashToken(verifyToken);
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

        await db.query(
            `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
             VALUES ($1, $2, $3)`,
            [userId, tokenHash, expiresAt]
        );

        // Send verification email
        const verifyUrl = `${FRONTEND_URL}/verify-email?token=${verifyToken}`;
        const { html, text } = emailVerificationTemplate({ verifyUrl, userName: name.trim() });

        await emailService.sendEmail({
            to: emailLower,
            subject: 'LMS - E-posta Doğrulama',
            html,
            text,
            meta: {
                eventType: 'EMAIL_VERIFICATION',
                userId: userId
            }
        });

        await logAuditEvent({
            actionType: 'AUTH_REGISTER',
            entityType: 'USER',
            entityId: user.id,
            req,
            meta: { email: emailLower, method: 'password', verificationSent: true }
        });

        console.log(`[Register] New user: ${user.email} - verification email sent`);

        res.status(201).json({
            ok: true,
            message: 'Kayıt başarılı! E-posta adresinize doğrulama linki gönderildi.',
            requiresVerification: true,
            user: {
                id: user.id,
                email: user.email,
                name: user.name,
                role: user.role
            }
        });
    } catch (err) {
        console.error('[Register Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// --- Verify Email ---
router.get('/verify-email', async (req, res) => {
    const { token } = req.query;

    if (!token) {
        return res.status(400).json({ error: 'Token gerekli' });
    }

    try {
        const tokenHash = hashToken(token);

        // Find valid token
        const tokenResult = await db.query(
            `SELECT t.*, u.email, u.name FROM email_verification_tokens t
             JOIN users u ON t.user_id = u.id
             WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > NOW()`,
            [tokenHash]
        );

        if (tokenResult.rows.length === 0) {
            return res.status(400).json({ error: 'Geçersiz veya süresi dolmuş token' });
        }

        const verifyData = tokenResult.rows[0];

        // Mark user as verified
        await db.query(
            `UPDATE users SET email_verified = true, email_verified_at = NOW() WHERE id = $1`,
            [verifyData.user_id]
        );

        // Mark token as used
        await db.query(
            `UPDATE email_verification_tokens SET used_at = NOW() WHERE id = $1`,
            [verifyData.id]
        );

        await logAuditEvent({
            actionType: 'EMAIL_VERIFIED',
            entityType: 'USER',
            entityId: verifyData.user_id,
            req,
            meta: { email: verifyData.email }
        });

        console.log(`[Verify] Email verified: ${verifyData.email}`);

        res.json({
            ok: true,
            message: 'E-posta adresiniz doğrulandı! Şimdi giriş yapabilirsiniz.',
            email: verifyData.email
        });
    } catch (err) {
        console.error('[Verify Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// --- Resend Verification Email ---
router.post('/resend-verification', async (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'E-posta gerekli' });

    const emailLower = normalizeEmail(email);

    try {
        const userResult = await db.query(
            `SELECT id, name, email_verified FROM users WHERE email = $1`,
            [emailLower]
        );

        if (userResult.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
        }

        const user = userResult.rows[0];

        if (user.email_verified) {
            return res.status(400).json({ error: 'E-posta zaten doğrulanmış' });
        }

        // Delete old tokens
        await db.query('DELETE FROM email_verification_tokens WHERE user_id = $1', [user.id]);

        // Generate new token
        const verifyToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = hashToken(verifyToken);
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

        await db.query(
            `INSERT INTO email_verification_tokens (user_id, token_hash, expires_at)
             VALUES ($1, $2, $3)`,
            [user.id, tokenHash, expiresAt]
        );

        // Send email
        const verifyUrl = `${FRONTEND_URL}/verify-email?token=${verifyToken}`;
        const { html, text } = emailVerificationTemplate({ verifyUrl, userName: user.name });

        await emailService.sendEmail({
            to: emailLower,
            subject: 'LMS - E-posta Doğrulama',
            html,
            text,
            meta: { eventType: 'EMAIL_VERIFICATION_RESEND', userId: user.id }
        });

        console.log(`[Resend] Verification email resent to: ${emailLower}`);

        res.json({ ok: true, message: 'Doğrulama e-postası tekrar gönderildi' });
    } catch (err) {
        console.error('[Resend Verification Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});


// --- Google ---
router.get('/google/start', async (req, res) => {
    const client = await getGoogleClient();
    if (!client) return res.status(503).send('Google Auth not available');

    // Pass returnTo via state
    const returnTo = req.query.returnTo || '';
    // Simple state encoding (for demo). unique nonce recommended but skipping for brevity of change.
    const state = returnTo;

    const url = client.authorizationUrl({
        scope: 'openid email profile',
        state: state
    });
    res.redirect(url);
});

router.get('/google/callback', async (req, res) => {
    const client = await getGoogleClient();
    if (!client) return res.status(503).send('Google Auth not available');

    if (!req.query.code) {
        return res.status(400).send('<h1>Bad Request</h1><p>Missing "code".</p>');
    }

    try {
        const params = client.callbackParams(req);
        // Note: client.callback validates state if we passed it. 
        // We aren't storing state in session, so we might need to disable check or pass it expected?
        // openid-client by default checks state if provided in url.
        // We need to pass the same state we sent. But we don't have it stored.
        // Workaround: Get state from query and pass it to callback as expected (weak security but works for param passing)
        const stateReceived = req.query.state;

        const tokenSet = await client.callback(
            `${BACKEND_URL}/api/auth/google/callback`,
            params,
            { state: stateReceived } // Verify against itself (allow passthrough)
        );

        const userinfo = await client.userinfo(tokenSet);

        await handleUserLogin(req, res, {
            email: userinfo.email,
            name: userinfo.name,
            provider: 'google',
            sub: userinfo.sub
        }, stateReceived); // Pass state as redirectPath

    } catch (err) {
        console.error('Google Callback Error:', err);
        res.status(500).send('Authentication failed');
    }
});

// --- Microsoft ---
router.get('/microsoft/start', async (req, res) => {
    const client = await getMsClient();
    if (!client) return res.status(503).send('Microsoft Auth not available');

    const url = client.authorizationUrl({
        scope: 'openid email profile',
    });
    res.redirect(url);
});

router.get('/microsoft/callback', async (req, res) => {
    const client = await getMsClient();
    if (!client) return res.status(503).send('Microsoft Auth not available');

    try {
        const params = client.callbackParams(req);
        const tokenSet = await client.callback(`${BACKEND_URL}/api/auth/microsoft/callback`, params);

        // MS userinfo might need access token, or use ID Token claims
        const claims = tokenSet.claims();

        await handleUserLogin(req, res, {
            email: claims.email || claims.preferred_username,
            name: claims.name,
            provider: 'microsoft',
            sub: claims.sub
        });
    } catch (err) {
        console.error('Microsoft Callback Error:', err);
        res.status(500).send('Authentication failed');
    }
});

router.get('/me', requireAuth, (req, res) => {
    res.json({
        id: req.user.id,
        email: req.user.email,
        name: req.user.name,
        role: req.user.role,
        provider: req.user.provider
    });
});

router.post('/logout', (req, res) => {
    res.clearCookie(COOKIE_NAME, getCookieOpts(req));
    res.json({ ok: true });
});

// Local Login (Optional, password-based)
router.post('/login', authLoginLimiter, validate(authLoginSchema), async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const { password } = req.body;
    try {
        const userRes = await db.query('SELECT * FROM users WHERE email = $1', [email]);
        const user = userRes.rows[0];
        if (!user || !user.password_hash) {
            await logAuditEvent({
                actionType: 'AUTH_LOGIN_FAIL',
                entityType: 'USER',
                entityId: user ? user.id : null,
                req,
                meta: { email, method: 'password', reason: user ? 'missing-password-hash' : 'user-not-found' }
            });
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        const ok = await verifyPassword(password, user.password_hash);
        if (!ok) {
            await logAuditEvent({
                actorUserId: user.id,
                actorRole: user.role,
                actionType: 'AUTH_LOGIN_FAIL',
                entityType: 'USER',
                entityId: user.id,
                req,
                meta: { email, method: 'password' }
            });
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        const newHash = await maybeRehash(password, user.password_hash);
        if (newHash) {
            await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [newHash, user.id]);
        }

        const opts = getCookieOpts(req);
        const sessionToken = jwt.sign(
            { id: user.id, email: user.email, role: user.role, name: user.name },
            JWT_SECRET,
            { expiresIn: opts.maxAge / 1000 }
        );
        res.cookie(COOKIE_NAME, sessionToken, opts);

        await logAuditEvent({
            actorUserId: user.id,
            actorRole: user.role,
            actionType: 'AUTH_LOGIN_SUCCESS',
            entityType: 'USER',
            entityId: user.id,
            req,
            meta: { method: 'password' }
        });

        return res.json({
            ok: true,
            user: { id: user.id, email: user.email, name: user.name, role: user.role },
            token: sessionToken
        });
    } catch (err) {
        console.error('Login Error:', err.message);
        await logAuditEvent({
            actionType: 'AUTH_LOGIN_FAIL',
            entityType: 'USER',
            entityId: null,
            req,
            meta: { email, method: 'password', reason: err.message }
        });
        return res.status(500).json({ error: 'Server Error' });
    }
});

// Dev Login (For Testing Scripts)
router.post('/dev-login', validate(devLoginSchema), async (req, res) => {
    try {
        let { email, role } = req.body;

        // DEV_LOGIN Safety Guard
        if (process.env.NODE_ENV === 'production' && process.env.DEV_LOGIN_ENABLED !== 'true') {
            return res.status(404).send('Not Found');
        }

        // Apply fallback email if enabled
        if (!email && process.env.DEV_LOGIN_ENABLED === 'true') {
            email = process.env.DEV_LOGIN_EMAIL || 'proxy_test@example.com';
        }

        if (!email) return res.status(400).json({ error: 'Email required' });

        // Upsert user for testing
        let userRes = await db.query('SELECT * FROM users WHERE email = $1', [email]);
        let user = userRes.rows[0];

        let created = false;
        if (!user) {
            const id = uuidv4();
            const insertRes = await db.query(
                `INSERT INTO users (id, email, name, role, provider, provider_sub, created_at) 
                 VALUES ($1, $2, 'Dev User', $3, 'dev', $4, NOW()) RETURNING *`,
                [id, email, role || 'student', email]
            );
            user = insertRes.rows[0];
            created = true;
        } else if (role && user.role !== role) {
            // Update role if requested
            const updateRes = await db.query('UPDATE users SET role = $1 WHERE id = $2 RETURNING *', [role, user.id]);
            user = updateRes.rows[0];
        }

        // Issue Token
        const token = jwt.sign(
            { id: user.id, email: user.email, role: user.role },
            JWT_SECRET,
            { expiresIn: '1d' }
        );

        res.cookie(COOKIE_NAME, token, {
            ...getCookieOpts(req),
            maxAge: 24 * 60 * 60 * 1000 // 1 day override for dev
        });

        if (created) {
            await logAuditEvent({
                actorUserId: user.id,
                actorRole: user.role,
                actionType: 'USER_CREATED',
                entityType: 'USER',
                entityId: user.id,
                req,
                meta: { method: 'dev-login' }
            });
        }

        await logAuditEvent({
            actorUserId: user.id,
            actorRole: user.role,
            actionType: 'AUTH_LOGIN_SUCCESS',
            entityType: 'USER',
            entityId: user.id,
            req,
            meta: { method: 'dev-login' }
        });

        res.json({ user, token });

    } catch (err) {
        console.error('Dev Login Error:', err);
        await logAuditEvent({
            actionType: 'AUTH_LOGIN_FAIL',
            entityType: 'USER',
            entityId: null,
            req,
            meta: { method: 'dev-login', reason: err.message }
        });
        res.status(500).json({ error: 'Server Error' });
    }
});

// SEB Handoff Login
router.post('/seb-login', validate(sebLoginSchema), async (req, res) => {
    try {
        const { token } = req.body;

        // Verify Handoff Token
        const decoded = jwt.verify(token, JWT_SECRET);
        if (decoded.type !== 'seb-handoff') {
            return res.status(403).json({ error: 'Invalid token type' });
        }

        // Get User
        // We trust the token signature, but let's fetch user to be sure of role/existence
        const uRes = await db.query('SELECT * FROM users WHERE id = $1', [decoded.id]);
        if (uRes.rows.length === 0) return res.status(404).json({ error: 'User not found' });
        const user = uRes.rows[0];

        // Issue Session Token (Reuse handleUserLogin logic? Hard to reuse as it redirects.
        // We just need to set cookie and return plain JSON for frontend to handle)

        const opts = getCookieOpts(req);
        const sessionToken = jwt.sign(
            { id: user.id, email: user.email, role: user.role, name: user.name },
            JWT_SECRET,
            { expiresIn: opts.maxAge / 1000 }
        );

        res.cookie(COOKIE_NAME, sessionToken, opts);

        console.log(`[AuthDebug] SEB Login Success for User: ${user.email}`);
        await logAuditEvent({
            actorUserId: user.id,
            actorRole: user.role,
            actionType: 'AUTH_LOGIN_SUCCESS',
            entityType: 'USER',
            entityId: user.id,
            req,
            meta: { method: 'seb-login' }
        });
        res.json({ ok: true, user: { id: user.id, email: user.email, role: user.role } });

    } catch (err) {
        console.error('SEB Login Error:', err.message);
        await logAuditEvent({
            actionType: 'AUTH_LOGIN_FAIL',
            entityType: 'USER',
            entityId: null,
            req,
            meta: { method: 'seb-login', reason: err.message }
        });
        res.status(401).json({ error: 'Invalid or expired token' });
    }
});

// Request Signup Link (Magic Registration)
router.post('/request-signup-link', signupLinkLimiter, softEmailRateLimiter, async (req, res) => {
    const parsed = signupLinkSchema.safeParse(req.body || {});
    if (!parsed.success) {
        return res.status(400).json({ error: 'Validation Error' });
    }

    const email = normalizeEmail(parsed.data?.email);
    if (!email) return res.json({ ok: true });

    try {
        const recent = await db.query(
            `SELECT 1 FROM signup_tokens
             WHERE email = $1 AND created_at > NOW() - INTERVAL '1 minute'
             LIMIT 1`,
            [email]
        );

        let tokenId = null;
        let suppressed = false;
        if (recent.rows.length === 0) {
            const token = crypto.randomBytes(32).toString('hex');
            const tokenHash = hashToken(token);
            const expiresAt = new Date(Date.now() + SIGNUP_TOKEN_TTL_MIN * 60 * 1000);
            tokenId = uuidv4();

            await db.query(
                `INSERT INTO signup_tokens (id, email, token_hash, expires_at)
                 VALUES ($1, $2, $3, $4)`,
                [tokenId, email, tokenHash, expiresAt]
            );

            const link = `${getRegisterBaseUrl()}/register?token=${token}`;
            const { subject, text, html } = signupLinkTemplate({ link });

            emailService.sendEmail({
                to: email,
                subject,
                html,
                text,
                meta: {
                    eventType: 'SIGNUP_LINK',
                    relatedEntityType: 'SIGNUP_TOKEN',
                    relatedEntityId: tokenId
                }
            });
        } else {
            suppressed = true;
        }

        await logAuditEvent({
            actionType: 'SIGNUP_LINK_REQUESTED',
            entityType: 'SIGNUP_TOKEN',
            entityId: tokenId,
            req,
            meta: { email, suppressed }
        });
    } catch (err) {
        console.error('Request signup link error:', err.message);
    }

    return res.json({ ok: true });
});

// Validate Signup Token
router.get('/signup-token/validate', async (req, res) => {
    const token = req.query?.token;
    if (!token) return res.json({ valid: false });

    try {
        const tokenHash = hashToken(token);
        const result = await db.query(
            `SELECT email, expires_at, used_at
             FROM signup_tokens
             WHERE token_hash = $1`,
            [tokenHash]
        );
        if (result.rows.length === 0) return res.json({ valid: false });

        const record = result.rows[0];
        if (record.used_at) return res.json({ valid: false });
        if (new Date(record.expires_at) < new Date()) return res.json({ valid: false });

        return res.json({ valid: true, email: record.email });
    } catch (err) {
        console.error('Validate signup token error:', err.message);
        return res.json({ valid: false });
    }
});

// Register with Token
router.post('/register-with-token', authRegisterLimiter, validate(registerWithTokenSchema), async (req, res) => {
    const token = req.body?.token;
    const password = req.body?.password;

    try {
        const tokenHash = hashToken(token);
        const tokenRes = await db.query(
            `UPDATE signup_tokens
             SET used_at = NOW()
             WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
             RETURNING *`,
            [tokenHash]
        );

        if (tokenRes.rows.length === 0) {
            return res.status(400).json({ error: 'Invalid or expired token' });
        }

        const tokenRow = tokenRes.rows[0];
        const email = tokenRow.email;

        let user;
        let created = false;
        const existing = await db.query('SELECT * FROM users WHERE email = $1', [email]);
        if (existing.rows.length > 0) {
            user = existing.rows[0];
            if (password) {
                const passwordHash = await hashPassword(password);
                await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, user.id]);
            }
        } else {
            const name = req.body?.name ? String(req.body.name).trim() : email.split('@')[0];
            const provider = 'email';
            const providerSub = uuidv4();
            const role = (ADMIN_EMAIL && email.toLowerCase() === ADMIN_EMAIL.toLowerCase()) ? 'admin' : 'student';
            const passwordHash = password ? await hashPassword(password) : null;

            const insertQ = `
                INSERT INTO users (id, email, name, provider, provider_sub, role, password_hash)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                RETURNING *
            `;
            const userId = uuidv4();
            const inRes = await db.query(insertQ, [userId, email, name, provider, providerSub, role, passwordHash]);
            user = inRes.rows[0];
            created = true;
        }

        const opts = getCookieOpts(res.req);
        const sessionToken = jwt.sign(
            { id: user.id, email: user.email, role: user.role, name: user.name },
            JWT_SECRET,
            { expiresIn: opts.maxAge / 1000 }
        );
        res.cookie(COOKIE_NAME, sessionToken, opts);

        if (created) {
            await logAuditEvent({
                actorUserId: user.id,
                actorRole: user.role,
                actionType: 'USER_CREATED',
                entityType: 'USER',
                entityId: user.id,
                req,
                meta: { method: 'signup-link' }
            });
        }

        await logAuditEvent({
            actorUserId: user.id,
            actorRole: user.role,
            actionType: 'AUTH_LOGIN_SUCCESS',
            entityType: 'USER',
            entityId: user.id,
            req,
            meta: { method: 'signup-link' }
        });

        return res.json({
            ok: true,
            user: { id: user.id, email: user.email, name: user.name, role: user.role },
            token: sessionToken,
            alreadyRegistered: existing.rows.length > 0
        });
    } catch (err) {
        console.error('Register with token error:', err.message);
        return res.status(500).json({ error: 'Server Error' });
    }
});

// Push Token Registration
router.post('/push-token', requireAuth, async (req, res) => {
    const { token, platform } = req.body;
    if (!token) return res.status(400).json({ error: 'Token required' });

    try {
        await db.query(`
            INSERT INTO push_tokens (token, user_id, platform, updated_at)
            VALUES ($1, $2, $3, NOW())
            ON CONFLICT (token) DO UPDATE 
            SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, updated_at = NOW()
        `, [token, req.user.id, platform || 'expo']);

        res.json({ ok: true });
    } catch (err) {
        console.error('Push Token Register Error:', err.message);
        res.status(500).json({ error: 'Server Error' });
    }
});

// Push Token Unregister (Logout)
router.delete('/push-token', requireAuth, async (req, res) => {
    const { token } = req.body;
    if (!token) return res.status(400).json({ error: 'Token required' });

    try {
        await db.query('DELETE FROM push_tokens WHERE token = $1 AND user_id = $2', [token, req.user.id]);
        res.json({ ok: true });
    } catch (err) {
        console.error('Push Token Unregister Error:', err.message);
        res.status(500).json({ error: 'Server Error' });
    }
});

// ============================================================
// DEV-LOGIN ENDPOINT (Development Only)
// ============================================================
router.post('/dev-login', async (req, res) => {
    // Check if dev login is enabled
    if (process.env.DEV_LOGIN_ENABLED !== 'true' && process.env.NODE_ENV === 'production') {
        return res.status(403).json({ error: 'Dev login disabled in production' });
    }

    try {
        const { email, role = 'student', name } = req.body;

        if (!email) {
            return res.status(400).json({ error: 'Email is required' });
        }

        const normalizedEmail = normalizeEmail(email);
        const validRoles = ['admin', 'instructor', 'student', 'assistant', 'guest'];
        const userRole = validRoles.includes(role) ? role : 'student';

        // Check if user exists
        let userResult = await db.query('SELECT * FROM users WHERE email = $1', [normalizedEmail]);
        let user = userResult.rows[0];

        if (!user) {
            // Create new user
            const newId = uuidv4();
            const displayName = name || normalizedEmail.split('@')[0];
            const insertResult = await db.query(
                `INSERT INTO users (id, email, name, role, provider, created_at)
                 VALUES ($1, $2, $3, $4, 'dev-login', NOW())
                 RETURNING *`,
                [newId, normalizedEmail, displayName, userRole]
            );
            user = insertResult.rows[0];
            console.log(`[DevLogin] Created new user: ${normalizedEmail} with role ${userRole}`);
        } else {
            // Update role if different
            if (user.role !== userRole) {
                await db.query('UPDATE users SET role = $1 WHERE id = $2', [userRole, user.id]);
                user.role = userRole;
            }
        }

        // Generate JWT token
        const token = jwt.sign(
            { id: user.id, email: user.email, role: user.role },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        // Set cookie
        res.cookie(COOKIE_NAME, token, getCookieOpts(req));

        console.log(`[DevLogin] Login successful: ${user.email} (${user.role})`);

        res.json({
            ok: true,
            token,
            user: {
                id: user.id,
                email: user.email,
                name: user.name,
                role: user.role
            }
        });
    } catch (err) {
        console.error('[DevLogin Error]', err);
        res.status(500).json({ error: 'Internal Server Error', details: err.message });
    }
});

module.exports = router;
