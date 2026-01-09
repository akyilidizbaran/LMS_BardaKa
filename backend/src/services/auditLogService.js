const db = require('../db');

const REDACT_KEYS = new Set([
    'password',
    'passwordHash',
    'token',
    'accessToken',
    'refreshToken',
    'authorization',
    'secret',
    'jwt',
    'cookie'
]);

const sanitizeMeta = (value) => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
        return value.map((item) => sanitizeMeta(item));
    }
    const sanitized = {};
    Object.entries(value).forEach(([key, val]) => {
        if (REDACT_KEYS.has(String(key))) return;
        if (typeof val === 'string' && val.length > 500) {
            sanitized[key] = `${val.slice(0, 500)}…`;
            return;
        }
        sanitized[key] = sanitizeMeta(val);
    });
    return sanitized;
};

const resolveIp = (req) => {
    if (!req) return null;
    const forwarded = req.headers?.['x-forwarded-for'];
    if (forwarded) return String(forwarded).split(',')[0].trim();
    return req.ip || null;
};

const logAuditEvent = async ({
    actorUserId = null,
    actorRole = null,
    actionType,
    entityType = null,
    entityId = null,
    req = null,
    meta = null
}) => {
    if (!actionType) return;
    try {
        await db.query(
            `INSERT INTO audit_logs
             (actor_user_id, actor_role, action_type, entity_type, entity_id, ip, user_agent, meta)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
                actorUserId,
                actorRole,
                actionType,
                entityType,
                entityId,
                resolveIp(req),
                req?.headers?.['user-agent'] || null,
                meta ? JSON.stringify(sanitizeMeta(meta)) : null
            ]
        );
    } catch (err) {
        console.error('Audit log write failed:', err.message);
    }
};

module.exports = { logAuditEvent };
