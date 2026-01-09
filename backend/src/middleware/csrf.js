/**
 * CSRF Middleware
 * Provides CSRF protection for browser-based requests while safely bypassing for mobile/API clients.
 */

const crypto = require('crypto');

const CSRF_COOKIE_NAME = '_csrf';
const CSRF_HEADER_NAME = 'x-csrf-token';
const CSRF_TOKEN_LENGTH = 32;

/**
 * Check if request is from mobile client (should bypass CSRF)
 */
const isMobileClient = (req) => {
    // Check for mobile header
    if (req.headers['x-lms-mobile'] === '1') return true;
    if (req.headers['x-mobile-client'] === '1') return true;

    // Check User-Agent for common mobile patterns
    const ua = (req.headers['user-agent'] || '').toLowerCase();
    if (ua.includes('expo') || ua.includes('okhttp') || ua.includes('react-native')) return true;

    return false;
};

/**
 * Check if request uses Bearer token auth (API client)
 */
const isBearerAuth = (req) => {
    const authHeader = req.headers.authorization;
    return authHeader && authHeader.toLowerCase().startsWith('bearer ');
};

/**
 * Generate a random CSRF token
 */
const generateToken = () => {
    return crypto.randomBytes(CSRF_TOKEN_LENGTH).toString('hex');
};

/**
 * Get or create CSRF token from cookie
 */
const getOrCreateToken = (req, res) => {
    let token = req.cookies[CSRF_COOKIE_NAME];

    if (!token) {
        token = generateToken();
        res.cookie(CSRF_COOKIE_NAME, token, {
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
            path: '/',
            maxAge: 24 * 60 * 60 * 1000 // 24 hours
        });
    }

    return token;
};

/**
 * CSRF validation middleware
 * Applies to state-changing methods (POST, PUT, PATCH, DELETE)
 * Bypasses for mobile clients and Bearer token auth
 */
const csrfProtection = (req, res, next) => {
    // Skip for safe methods
    const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
    if (safeMethods.includes(req.method)) {
        return next();
    }

    // Bypass for mobile clients
    if (isMobileClient(req)) {
        return next();
    }

    // Bypass for Bearer token auth (API clients)
    if (isBearerAuth(req)) {
        return next();
    }

    // Validate CSRF token for browser requests
    const cookieToken = req.cookies[CSRF_COOKIE_NAME];
    const headerToken = req.headers[CSRF_HEADER_NAME];

    if (!cookieToken || !headerToken) {
        return res.status(403).json({
            error: 'CSRF token missing',
            code: 'CSRF_INVALID'
        });
    }

    // Constant-time comparison to prevent timing attacks
    const tokenBuffer = Buffer.from(cookieToken);
    const headerBuffer = Buffer.from(headerToken);

    if (tokenBuffer.length !== headerBuffer.length || !crypto.timingSafeEqual(tokenBuffer, headerBuffer)) {
        return res.status(403).json({
            error: 'CSRF token mismatch',
            code: 'CSRF_INVALID'
        });
    }

    next();
};

/**
 * CSRF token endpoint handler
 * GET /api/csrf - Returns token and sets cookie
 */
const csrfTokenEndpoint = (req, res) => {
    const token = getOrCreateToken(req, res);
    res.json({ csrfToken: token });
};

/**
 * Attach CSRF routes and middleware to app
 */
const setupCsrf = (app) => {
    // Token endpoint (must be before protection middleware for GET requests)
    app.get('/api/csrf', csrfTokenEndpoint);

    // Apply protection to all API routes
    app.use('/api', csrfProtection);

    console.log('[CSRF] Protection enabled for browser requests');
};

module.exports = {
    csrfProtection,
    csrfTokenEndpoint,
    setupCsrf,
    isMobileClient,
    isBearerAuth,
    getOrCreateToken,
    CSRF_COOKIE_NAME,
    CSRF_HEADER_NAME
};
