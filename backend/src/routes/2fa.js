/**
 * Two-Factor Authentication (2FA) Routes
 * Optional TOTP-based 2FA for user accounts
 */
const express = require('express');
const router = express.Router();
const { authenticator } = require('otplib');
const QRCode = require('qrcode');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { logAuditEvent } = require('../services/auditLogService');

const APP_NAME = 'LMS';

// GET /api/2fa/status - Check if 2FA is enabled for current user
router.get('/status', requireAuth, async (req, res) => {
    try {
        const result = await db.query(
            'SELECT totp_enabled, totp_enabled_at FROM users WHERE id = $1',
            [req.user.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Kullanıcı bulunamadı' });
        }

        const user = result.rows[0];
        res.json({
            enabled: user.totp_enabled || false,
            enabledAt: user.totp_enabled_at
        });
    } catch (err) {
        console.error('[2FA Status Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// POST /api/2fa/setup - Generate new TOTP secret and QR code
router.post('/setup', requireAuth, async (req, res) => {
    try {
        // Check if already enabled
        const existing = await db.query(
            'SELECT totp_enabled FROM users WHERE id = $1',
            [req.user.id]
        );

        if (existing.rows[0]?.totp_enabled) {
            return res.status(400).json({ error: '2FA zaten etkin' });
        }

        // Generate new secret
        const secret = authenticator.generateSecret();

        // Store secret temporarily (not enabled yet)
        await db.query(
            'UPDATE users SET totp_secret = $1 WHERE id = $2',
            [secret, req.user.id]
        );

        // Generate otpauth URI
        const otpauthUrl = authenticator.keyuri(req.user.email, APP_NAME, secret);

        // Generate QR code as data URL
        const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl);

        console.log(`[2FA] Setup initiated for: ${req.user.email}`);

        res.json({
            ok: true,
            secret,
            qrCode: qrCodeDataUrl,
            message: 'QR kodu tarayın ve doğrulama kodunu girin'
        });
    } catch (err) {
        console.error('[2FA Setup Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// POST /api/2fa/enable - Verify TOTP and enable 2FA
router.post('/enable', requireAuth, async (req, res) => {
    const { code } = req.body;

    if (!code || code.length !== 6) {
        return res.status(400).json({ error: '6 haneli doğrulama kodu gerekli' });
    }

    try {
        // Get user's secret
        const result = await db.query(
            'SELECT totp_secret, totp_enabled FROM users WHERE id = $1',
            [req.user.id]
        );

        const user = result.rows[0];

        if (!user || !user.totp_secret) {
            return res.status(400).json({ error: 'Önce 2FA kurulumu yapın' });
        }

        if (user.totp_enabled) {
            return res.status(400).json({ error: '2FA zaten etkin' });
        }

        // Verify the code
        const isValid = authenticator.verify({ token: code, secret: user.totp_secret });

        if (!isValid) {
            return res.status(400).json({ error: 'Geçersiz doğrulama kodu' });
        }

        // Enable 2FA
        await db.query(
            'UPDATE users SET totp_enabled = true, totp_enabled_at = NOW() WHERE id = $1',
            [req.user.id]
        );

        await logAuditEvent({
            actionType: '2FA_ENABLED',
            entityType: 'USER',
            entityId: req.user.id,
            req,
            meta: { email: req.user.email }
        });

        console.log(`[2FA] Enabled for: ${req.user.email}`);

        res.json({
            ok: true,
            message: '2FA başarıyla etkinleştirildi'
        });
    } catch (err) {
        console.error('[2FA Enable Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// POST /api/2fa/disable - Disable 2FA (requires current code)
router.post('/disable', requireAuth, async (req, res) => {
    const { code } = req.body;

    if (!code || code.length !== 6) {
        return res.status(400).json({ error: '6 haneli doğrulama kodu gerekli' });
    }

    try {
        const result = await db.query(
            'SELECT totp_secret, totp_enabled FROM users WHERE id = $1',
            [req.user.id]
        );

        const user = result.rows[0];

        if (!user?.totp_enabled) {
            return res.status(400).json({ error: '2FA etkin değil' });
        }

        // Verify the code
        const isValid = authenticator.verify({ token: code, secret: user.totp_secret });

        if (!isValid) {
            return res.status(400).json({ error: 'Geçersiz doğrulama kodu' });
        }

        // Disable 2FA
        await db.query(
            'UPDATE users SET totp_enabled = false, totp_secret = NULL, totp_enabled_at = NULL WHERE id = $1',
            [req.user.id]
        );

        await logAuditEvent({
            actionType: '2FA_DISABLED',
            entityType: 'USER',
            entityId: req.user.id,
            req,
            meta: { email: req.user.email }
        });

        console.log(`[2FA] Disabled for: ${req.user.email}`);

        res.json({
            ok: true,
            message: '2FA devre dışı bırakıldı'
        });
    } catch (err) {
        console.error('[2FA Disable Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// POST /api/2fa/verify - Verify TOTP code during login
router.post('/verify', async (req, res) => {
    const { userId, code } = req.body;

    if (!userId || !code) {
        return res.status(400).json({ error: 'userId ve code gerekli' });
    }

    try {
        const result = await db.query(
            'SELECT id, email, name, role, totp_secret, totp_enabled FROM users WHERE id = $1',
            [userId]
        );

        const user = result.rows[0];

        if (!user || !user.totp_enabled) {
            return res.status(400).json({ error: '2FA bu kullanıcı için etkin değil' });
        }

        const isValid = authenticator.verify({ token: code, secret: user.totp_secret });

        if (!isValid) {
            await logAuditEvent({
                actionType: '2FA_VERIFY_FAIL',
                entityType: 'USER',
                entityId: user.id,
                req,
                meta: { email: user.email }
            });
            return res.status(401).json({ error: 'Geçersiz doğrulama kodu' });
        }

        // Generate JWT token (import from auth.js or duplicate logic)
        const jwt = require('jsonwebtoken');
        const JWT_SECRET = process.env.JWT_ACCESS_SECRET;
        const COOKIE_NAME = process.env.JWT_COOKIE_NAME || 'access_token';

        const token = jwt.sign(
            { id: user.id, email: user.email, role: user.role },
            JWT_SECRET,
            { expiresIn: '7d' }
        );

        // Set cookie
        res.cookie(COOKIE_NAME, token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            maxAge: 7 * 24 * 60 * 60 * 1000
        });

        await logAuditEvent({
            actionType: '2FA_VERIFY_SUCCESS',
            entityType: 'USER',
            entityId: user.id,
            req,
            meta: { email: user.email }
        });

        console.log(`[2FA] Verified for: ${user.email}`);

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
        console.error('[2FA Verify Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

module.exports = router;
