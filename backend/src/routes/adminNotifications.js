const express = require('express');
const router = express.Router();
const { requireAuth, requireRole } = require('../middleware/auth');
const { z } = require('zod');
const { validate } = require('../middleware/validation');
const emailService = require('../services/emailService');
const db = require('../db');

const parseBool = (value, fallback = false) => {
    if (value === undefined || value === null || value === '') return fallback;
    return ['true', '1', 'yes', 'y', 'on'].includes(String(value).toLowerCase());
};

const getProvider = () => {
    if (process.env.RESEND_API_KEY) return 'resend';
    if (process.env.SMTP_HOST) return 'smtp';
    return 'none';
};

const getConfiguredFrom = () => process.env.EMAIL_FROM || 'LMS <noreply@lms.local>';

const testEmailSchema = z.object({
    toEmail: z.string().email().optional()
}).optional();

// Admin-only
router.use(requireAuth);
router.use(requireRole(['admin']));

// GET /api/admin/notifications/status
router.get('/status', async (req, res) => {
    res.json({
        emailEnabled: parseBool(process.env.EMAIL_ENABLED, false),
        provider: getProvider(),
        configuredFrom: getConfiguredFrom(),
        activeEvents: [
            { type: 'EXAM_PUBLISHED', enabled: true },
            { type: 'EXAM_STARTED', enabled: true },
            { type: 'EXAM_GRADED', enabled: true },
            { type: 'ASSIGNMENT_ASSIGNED', enabled: true },
            { type: 'ASSIGNMENT_GRADED', enabled: true },
            { type: 'SIGNUP_LINK', enabled: true },
            { type: 'TEST_EMAIL', enabled: true }
        ]
    });
});

// GET /api/admin/notifications/logs?limit=50
router.get('/logs', async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
    try {
        const result = await db.query(
            `SELECT event_type as "eventType",
                    to_email as "toEmail",
                    status,
                    created_at as "createdAt",
                    LEFT(error_message, 200) as "errorMessage"
             FROM email_logs
             ORDER BY created_at DESC
             LIMIT $1`,
            [limit]
        );
        res.json({ logs: result.rows });
    } catch (err) {
        console.error('Notification logs error:', err.message);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/admin/notifications/test-email
router.post('/test-email', validate(testEmailSchema), async (req, res) => {
    try {
        const toEmail = req.body?.toEmail || req.user.email;
        if (!toEmail) return res.status(400).json({ error: 'toEmail required' });

        const subject = 'LMS Test Email';
        const html = '<p>This is a test notification email.</p>';
        const text = 'This is a test notification email.';

        const result = await emailService.sendEmail({
            to: toEmail,
            subject,
            html,
            text,
            meta: {
                eventType: 'TEST_EMAIL',
                userId: req.user.id,
                relatedEntityType: 'ADMIN',
                relatedEntityId: req.user.id
            }
        });

        res.json({ ok: true, result });
    } catch (err) {
        console.error('Test email error:', err.message);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
