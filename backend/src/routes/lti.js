/**
 * LTI 1.3 (Learning Tools Interoperability) Routes
 * Enables integration with external learning tools like H5P, Turnitin, Jitsi, etc.
 */
const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logAuditEvent } = require('../services/auditLogService');
const { v4: uuidv4 } = require('uuid');

const BACKEND_URL = process.env.BACKEND_BASE_URL || 'http://localhost:3000';
const FRONTEND_URL = process.env.FRONTEND_BASE_URL || 'http://localhost:4000';
const LTI_PRIVATE_KEY = process.env.LTI_PRIVATE_KEY || crypto.randomBytes(32).toString('hex');

// ==================== TOOL MANAGEMENT ====================

/**
 * GET /api/lti/tools - List all registered LTI tools
 */
router.get('/tools', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const result = await db.query(
            `SELECT id, name, description, client_id, deployment_id, auth_login_url, enabled, created_at
             FROM lti_tools ORDER BY name`
        );
        res.json(result.rows);
    } catch (err) {
        console.error('[LTI List Tools Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * POST /api/lti/tools - Register new LTI tool
 */
router.post('/tools', requireAuth, requireRole(['admin']), async (req, res) => {
    const { name, description, authLoginUrl, authTokenUrl, keysetUrl, publicKey } = req.body;

    if (!name || !authLoginUrl || !authTokenUrl) {
        return res.status(400).json({ error: 'Name, authLoginUrl ve authTokenUrl gerekli' });
    }

    try {
        const toolId = uuidv4();
        const clientId = `lti_${uuidv4().replace(/-/g, '').substring(0, 16)}`;
        const deploymentId = `deployment_${Date.now()}`;

        // Generate key pair for this tool
        const { publicKey: pubKey, privateKey: privKey } = crypto.generateKeyPairSync('rsa', {
            modulusLength: 2048,
            publicKeyEncoding: { type: 'spki', format: 'pem' },
            privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
        });

        await db.query(
            `INSERT INTO lti_tools 
             (id, name, description, client_id, deployment_id, platform_id, auth_login_url, auth_token_url, keyset_url, public_key, private_key, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
            [toolId, name, description, clientId, deploymentId, BACKEND_URL, authLoginUrl, authTokenUrl, keysetUrl, publicKey || pubKey, privKey, req.user.id]
        );

        await logAuditEvent({
            actionType: 'LTI_TOOL_REGISTER',
            entityType: 'LTI_TOOL',
            entityId: toolId,
            req,
            meta: { name, clientId }
        });

        console.log(`[LTI] Tool registered: ${name} (${clientId})`);

        res.status(201).json({
            ok: true,
            toolId,
            clientId,
            deploymentId,
            message: 'Araç başarıyla kaydedildi'
        });
    } catch (err) {
        console.error('[LTI Register Tool Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * DELETE /api/lti/tools/:toolId - Delete LTI tool
 */
router.delete('/tools/:toolId', requireAuth, requireRole(['admin']), async (req, res) => {
    try {
        await db.query('DELETE FROM lti_launches WHERE tool_id = $1', [req.params.toolId]);
        await db.query('DELETE FROM lti_tools WHERE id = $1', [req.params.toolId]);

        await logAuditEvent({
            actionType: 'LTI_TOOL_DELETE',
            entityType: 'LTI_TOOL',
            entityId: req.params.toolId,
            req
        });

        res.json({ ok: true, message: 'Araç silindi' });
    } catch (err) {
        console.error('[LTI Delete Tool Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// ==================== LTI 1.3 LAUNCH FLOW ====================

/**
 * GET /api/lti/launch/:toolId - Initiate LTI launch (OIDC Login Initiation)
 */
router.get('/launch/:toolId', requireAuth, async (req, res) => {
    const { courseId, resourceId } = req.query;

    try {
        const toolResult = await db.query(
            'SELECT * FROM lti_tools WHERE id = $1 AND enabled = true',
            [req.params.toolId]
        );

        if (toolResult.rows.length === 0) {
            return res.status(404).json({ error: 'Araç bulunamadı veya devre dışı' });
        }

        const tool = toolResult.rows[0];

        // Generate state and nonce
        const state = crypto.randomBytes(32).toString('hex');
        const nonce = crypto.randomBytes(16).toString('hex');

        // Store launch data
        const launchId = uuidv4();
        await db.query(
            `INSERT INTO lti_launches (id, tool_id, user_id, context_id, resource_link_id, state, nonce, expires_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, NOW() + INTERVAL '10 minutes')`,
            [launchId, tool.id, req.user.id, courseId, resourceId, state, nonce]
        );

        // Build OIDC login initiation request
        const loginParams = new URLSearchParams({
            iss: BACKEND_URL,
            login_hint: req.user.id,
            target_link_uri: `${BACKEND_URL}/api/lti/callback`,
            lti_message_hint: launchId,
            client_id: tool.client_id,
            lti_deployment_id: tool.deployment_id
        });

        res.redirect(`${tool.auth_login_url}?${loginParams.toString()}`);

    } catch (err) {
        console.error('[LTI Launch Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * POST /api/lti/auth - Authentication Response (from tool)
 */
router.post('/auth', async (req, res) => {
    const { state, id_token } = req.body;

    if (!state || !id_token) {
        return res.status(400).json({ error: 'state ve id_token gerekli' });
    }

    try {
        // Find launch by state
        const launchResult = await db.query(
            `SELECT l.*, t.* FROM lti_launches l
             JOIN lti_tools t ON l.tool_id = t.id
             WHERE l.state = $1 AND l.expires_at > NOW()`,
            [state]
        );

        if (launchResult.rows.length === 0) {
            return res.status(400).json({ error: 'Geçersiz veya süresi dolmuş state' });
        }

        const launch = launchResult.rows[0];

        // Verify JWT (in production, verify signature with tool's public key)
        const decoded = jwt.decode(id_token);

        // Store claims
        await db.query(
            'UPDATE lti_launches SET claims = $1 WHERE id = $2',
            [JSON.stringify(decoded), launch.id]
        );

        // Redirect to tool with success
        res.json({
            ok: true,
            launchId: launch.id,
            claims: decoded
        });

    } catch (err) {
        console.error('[LTI Auth Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * POST /api/lti/callback - LTI Resource Link Launch (our platform as Tool)
 */
router.post('/callback', async (req, res) => {
    const { id_token, state } = req.body;

    try {
        // Decode the ID token
        const claims = jwt.decode(id_token);

        if (!claims) {
            return res.status(400).json({ error: 'Geçersiz id_token' });
        }

        // Extract LTI claims
        const userId = claims.sub;
        const userName = claims.name || claims.given_name || 'LTI User';
        const userEmail = claims.email;
        const contextId = claims['https://purl.imsglobal.org/spec/lti/claim/context']?.id;
        const resourceLinkId = claims['https://purl.imsglobal.org/spec/lti/claim/resource_link']?.id;
        const roles = claims['https://purl.imsglobal.org/spec/lti/claim/roles'] || [];

        // Determine role
        let role = 'student';
        if (roles.some(r => r.includes('Instructor') || r.includes('Administrator'))) {
            role = 'instructor';
        }

        console.log(`[LTI Callback] User: ${userName} (${userEmail}), Role: ${role}`);

        // Here you would typically:
        // 1. Create/update user in your system
        // 2. Enroll them in the course if contextId provided
        // 3. Redirect to the appropriate resource

        // For now, redirect to frontend with session info
        const sessionToken = jwt.sign(
            {
                lti: true,
                userId,
                email: userEmail,
                name: userName,
                role,
                contextId,
                resourceLinkId
            },
            process.env.JWT_ACCESS_SECRET || 'lti-secret',
            { expiresIn: '2h' }
        );

        res.redirect(`${FRONTEND_URL}/lti/session?token=${sessionToken}`);

    } catch (err) {
        console.error('[LTI Callback Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// ==================== PLATFORM CONFIGURATION ====================

/**
 * GET /api/lti/jwks - JSON Web Key Set (for tools to verify our signatures)
 */
router.get('/jwks', async (req, res) => {
    try {
        // Get all active tools' public keys
        const result = await db.query(
            'SELECT public_key FROM lti_tools WHERE enabled = true LIMIT 1'
        );

        const keys = [];

        // For simplicity, use a single platform key
        // In production, generate proper JWK from RSA public key
        const platformKey = {
            kty: 'RSA',
            use: 'sig',
            alg: 'RS256',
            kid: 'lms-platform-key-1',
            // In production: convert PEM to JWK format
            n: 'placeholder_n_value',
            e: 'AQAB'
        };

        keys.push(platformKey);

        res.json({ keys });
    } catch (err) {
        console.error('[LTI JWKS Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * GET /api/lti/config - Platform configuration for tool registration
 */
router.get('/config', (req, res) => {
    res.json({
        issuer: BACKEND_URL,
        authorization_endpoint: `${BACKEND_URL}/api/lti/auth`,
        token_endpoint: `${BACKEND_URL}/api/lti/token`,
        jwks_uri: `${BACKEND_URL}/api/lti/jwks`,
        registration_endpoint: `${BACKEND_URL}/api/lti/register`,
        scopes_supported: ['openid'],
        response_types_supported: ['id_token'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        claims_supported: ['sub', 'iss', 'name', 'email', 'given_name', 'family_name'],
        'https://purl.imsglobal.org/spec/lti-platform-configuration': {
            product_family_code: 'LMS',
            version: '1.0.0',
            messages_supported: [
                { type: 'LtiResourceLinkRequest' },
                { type: 'LtiDeepLinkingRequest' }
            ],
            variables: []
        }
    });
});

// ==================== DEEP LINKING ====================

/**
 * POST /api/lti/deep-link - Handle deep linking response from tool
 */
router.post('/deep-link', requireAuth, async (req, res) => {
    const { jwt: dlJwt, toolId, courseId } = req.body;

    try {
        const claims = jwt.decode(dlJwt);

        if (!claims) {
            return res.status(400).json({ error: 'Geçersiz deep linking JWT' });
        }

        const contentItems = claims['https://purl.imsglobal.org/spec/lti-dl/claim/content_items'] || [];

        console.log(`[LTI Deep Link] Received ${contentItems.length} items for course ${courseId}`);

        // Here you would save the content items as course materials
        // For now, just return them
        res.json({
            ok: true,
            items: contentItems,
            message: `${contentItems.length} içerik alındı`
        });

    } catch (err) {
        console.error('[LTI Deep Link Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

module.exports = router;
