const rateLimit = require('express-rate-limit');

const isBypassed = () => {
    const flag = String(process.env.DEV_RATE_LIMIT_BYPASS || '').toLowerCase();
    if (flag === 'true') return true;
    if (flag === 'false') return false;
    return process.env.NODE_ENV !== 'production';
};

const buildLimiter = (options) => rateLimit({
    ...options,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => isBypassed() || (options.skip && options.skip(req))
});

const authLoginLimiter = buildLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: { error: 'Too many login attempts. Please try again later.' }
});

const authRegisterLimiter = buildLimiter({
    windowMs: 15 * 60 * 1000,
    max: 5,
    message: { error: 'Too many registration attempts. Please try again later.' }
});

const signupLinkLimiter = buildLimiter({
    windowMs: 10 * 60 * 1000,
    max: 3,
    message: { error: 'Too many signup link requests. Please try again later.' }
});

const examStartLimiter = buildLimiter({
    windowMs: 5 * 60 * 1000,
    max: 20,
    message: { error: 'Too many exam start attempts. Please slow down.' }
});

const proctoringPresignLimiter = buildLimiter({
    windowMs: 5 * 60 * 1000,
    max: 60,
    message: { error: 'Too many upload requests. Please slow down.' }
});

const softEmailRateLimiter = (() => {
    const hits = new Map();
    const windowMs = 10 * 60 * 1000;
    const max = 3;

    const cleanup = (now) => {
        for (const [key, entry] of hits.entries()) {
            if (now - entry.firstSeen > windowMs) {
                hits.delete(key);
            }
        }
    };

    return (req, res, next) => {
        if (isBypassed()) return next();
        const email = String(req.body?.email || '').trim().toLowerCase();
        if (!email) return next();
        const now = Date.now();
        cleanup(now);
        const entry = hits.get(email) || { count: 0, firstSeen: now };
        entry.count += 1;
        hits.set(email, entry);
        if (entry.count > max) {
            return res.status(429).json({ error: 'Too many signup link requests for this email.' });
        }
        return next();
    };
})();

module.exports = {
    isBypassed,
    authLoginLimiter,
    authRegisterLimiter,
    signupLinkLimiter,
    softEmailRateLimiter,
    examStartLimiter,
    proctoringPresignLimiter
};
