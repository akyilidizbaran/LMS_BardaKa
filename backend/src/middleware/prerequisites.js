/**
 * Prerequisite Middleware
 * Enforces prerequisite requirements for courses and exams
 */

const prerequisiteService = require('../services/prerequisiteService');

/**
 * Create middleware that checks prerequisites before allowing access
 * @param {Function} targetTypeResolver - Function that returns { type, id } from req
 * @returns {Function} Express middleware
 * 
 * Usage:
 *   router.get('/courses/:id', requirePrerequisites((req) => ({ type: 'course', id: req.params.id })), handler)
 *   router.post('/exams/:id/start', requirePrerequisites((req) => ({ type: 'exam', id: req.params.id })), handler)
 */
const requirePrerequisites = (targetTypeResolver) => {
    return async (req, res, next) => {
        try {
            // Must be authenticated
            if (!req.user) {
                return res.status(401).json({ error: 'Authentication required' });
            }

            // Admins and instructors bypass prerequisites
            if (req.user.role === 'admin' || req.user.role === 'instructor') {
                return next();
            }

            // Get target info
            const target = targetTypeResolver(req);
            if (!target || !target.type || !target.id) {
                return next(); // No target, skip check
            }

            // Check prerequisites
            const result = await prerequisiteService.checkPrerequisites(
                req.user.id,
                target.type,
                target.id
            );

            if (!result.allowed) {
                return res.status(403).json({
                    error: 'Prerequisites not met',
                    code: 'PREREQUISITES_NOT_MET',
                    missing: result.missing,
                    completed: result.completed
                });
            }

            // All prerequisites met
            next();
        } catch (err) {
            console.error('Prerequisite check error:', err);
            next(); // On error, allow access to avoid blocking users
        }
    };
};

/**
 * Middleware to attach prerequisite status to request (informational only, doesn't block)
 */
const attachPrerequisiteStatus = (targetTypeResolver) => {
    return async (req, res, next) => {
        try {
            if (!req.user) return next();

            const target = targetTypeResolver(req);
            if (!target || !target.type || !target.id) return next();

            const result = await prerequisiteService.checkPrerequisites(
                req.user.id,
                target.type,
                target.id
            );

            req.prerequisiteStatus = result;
            next();
        } catch (err) {
            console.error('Prerequisite status error:', err);
            next();
        }
    };
};

module.exports = {
    requirePrerequisites,
    attachPrerequisiteStatus
};
