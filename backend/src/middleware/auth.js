const jwt = require('jsonwebtoken');
const db = require('../db');
const { ROLES, ALL_ROLES, hasPermission, isValidRole } = require('../constants/roles');

const JWT_SECRET = process.env.JWT_ACCESS_SECRET;
const COOKIE_NAME = process.env.JWT_COOKIE_NAME || 'access_token';

const getBearerToken = (req) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || typeof authHeader !== 'string') return null;
    if (authHeader.toLowerCase().startsWith('bearer ')) {
        return authHeader.slice(7).trim();
    }
    return null;
};

const requireAuth = async (req, res, next) => {
    const token = getBearerToken(req) || req.cookies[COOKIE_NAME];

    if (!token) {
        console.log('Auth Failed: No token provided');
        return res.status(401).json({ error: 'Unauthorized: No token provided' });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET);

        // Verify user exists in DB to prevent stale token usage (FK violations)
        const userRes = await db.query('SELECT id, role, name, email FROM users WHERE id = $1', [decoded.id]);
        if (userRes.rows.length === 0) {
            console.log('Auth Failed: User not found in DB', decoded.id);
            // Auto-invalidate stale cookie with EXACT options
            const COOKIE_NAME = process.env.JWT_COOKIE_NAME || 'access_token';
            const FRONTEND_URL = process.env.FRONTEND_BASE_URL || 'http://localhost';

            const clearOpts = {
                httpOnly: true,
                sameSite: 'lax',
                secure: process.env.NODE_ENV === 'production' &&
                    (req.secure || req.headers['x-forwarded-proto'] === 'https') &&
                    !FRONTEND_URL.includes('localhost') && !FRONTEND_URL.includes('127.0.0.1'),
                path: '/'
            };

            console.log('[AuthDebug] Clearing Cookie with opts:', clearOpts);
            res.clearCookie(COOKIE_NAME, clearOpts);

            return res.status(401).json({ error: 'Unauthorized: User not found' });
        }

        // Use DB role/data to ensure freshness
        req.user = userRes.rows[0];
        console.log(`[AuthDebug] Auth Success. TokenID: ${decoded.id}, DB_ID: ${req.user.id}, Role: ${req.user.role}`);
        next();
    } catch (err) {
        console.error('Auth Error:', err.message);
        return res.status(401).json({ error: 'Unauthorized: Invalid token' });
    }
};

/**
 * Require one of the specified roles
 * @param {string[]} roles - Array of allowed roles
 */
const requireRole = (roles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ error: 'Unauthorized: Not authenticated' });
        }
        if (!roles.includes(req.user.role)) {
            return res.status(403).json({ error: 'Forbidden: Insufficient privileges' });
        }
        next();
    };
};

/**
 * Require a specific permission
 * @param {string} permission - Permission key from PERMISSIONS
 */
const requirePermission = (permission) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({ error: 'Unauthorized: Not authenticated' });
        }
        if (!hasPermission(req.user.role, permission)) {
            return res.status(403).json({
                error: 'Forbidden: Insufficient privileges',
                required: permission
            });
        }
        next();
    };
};

/**
 * Restrict guest users from accessing endpoint
 */
const denyGuest = (req, res, next) => {
    if (!req.user) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    if (req.user.role === ROLES.GUEST) {
        return res.status(403).json({ error: 'Forbidden: Guest access not allowed' });
    }
    next();
};

/**
 * Allow only admin role
 */
const requireAdmin = requireRole([ROLES.ADMIN]);

/**
 * Allow admin or instructor
 */
const requireInstructor = requireRole([ROLES.ADMIN, ROLES.INSTRUCTOR]);

/**
 * Allow admin, instructor, or assistant
 */
const requireStaff = requireRole([ROLES.ADMIN, ROLES.INSTRUCTOR, ROLES.ASSISTANT]);

module.exports = {
    requireAuth,
    requireRole,
    requirePermission,
    requireAdmin,
    requireInstructor,
    requireStaff,
    denyGuest,
    ROLES,
    ALL_ROLES
};
