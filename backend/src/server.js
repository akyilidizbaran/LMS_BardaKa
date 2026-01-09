// Load secrets with absolute paths
const path = require('path');
// Attempt to load secrets (works on Host with C:\final\secrets structure)
// In Docker, these files rely on volume mounts or are skipped (env vars provided by env_file)
require('dotenv').config({ path: path.join(__dirname, '../../secrets/oauth.env') });
require('dotenv').config({ path: path.join(__dirname, '../../secrets/app.env') });
require('dotenv').config({ path: path.join(__dirname, '../../secrets/integrations.env') });
require('dotenv').config({ path: path.join(__dirname, '../../secrets/minio.env') });
// Local host override
// Local host override (Only if NOT in production)
if (process.env.NODE_ENV !== 'production') {
    require('dotenv').config({ path: path.join(__dirname, '../.env'), override: true });
}

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
let csrf = null;
try {
    csrf = require('csurf');
} catch (err) {
    csrf = null;
}
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const { v4: uuidv4 } = require('uuid');
const { z } = require('zod');

// Middleware
const { httpLogger, logger } = require('./middleware/logger');
const errorHandler = require('./middleware/errorHandler');

// Integrations
const pool = require('./db');
const mattermost = require('./integrations/mattermost');

// Routes
const authRoutes = require('./routes/auth');
const courseRoutes = require('./routes/courses');
const materialRoutes = require('./routes/materials');
const assignmentRoutes = require('./routes/assignments');
const adminNotificationsRoutes = require('./routes/adminNotifications');
const { requireAuth } = require('./middleware/auth');
const { isBypassed } = require('./middleware/rateLimiters');

// Environment Validation
const requiredEnv = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'MINIO_INTERNAL_ENDPOINT', 'MINIO_BUCKET'];

// DATA URL HACK for Local Host execution (Only if NOT in production)
if (process.env.NODE_ENV !== 'production' && process.env.DATABASE_URL && process.env.DATABASE_URL.includes('@postgres:5432')) {
    console.log('WARN: Detected Docker DB URL on Host. Swapping to localhost.');
    process.env.DATABASE_URL = process.env.DATABASE_URL.replace('@postgres:5432', '@localhost:5432');
} else {
    // Log Prod URL for debugging (masked)
    if (process.env.DATABASE_URL) console.log('PROD DB URL:', process.env.DATABASE_URL.replace(/:[^:@]+@/, ':***@'));
}

const missingEnv = requiredEnv.filter(k => !process.env[k]);
if (missingEnv.length > 0) {
    console.error(`MISSING ENV VARS: ${missingEnv.join(', ')}`);
    process.exit(1);
}

const app = express();
// Trust Proxy (Caddy)
app.set('trust proxy', 1);
app.disable('x-powered-by');

const PORT = process.env.PORT || 3000;
const JITSI_BASE_URL = process.env.JITSI_BASE_URL || 'http://localhost:4001';

// Security Headers
const cspEnabled = process.env.CSP_ENABLED === 'true';
const cspReportOnly = process.env.CSP_REPORT_ONLY === 'true';
const hstsEnabled = process.env.HSTS_ENABLED === 'true';
const isProd = process.env.NODE_ENV === 'production';

const cspDirectives = {
    defaultSrc: ["'self'"],
    baseUri: ["'self'"],
    objectSrc: ["'none'"],
    imgSrc: ["'self'", 'data:', 'blob:'],
    mediaSrc: ["'self'", 'blob:'],
    fontSrc: ["'self'", 'data:'],
    connectSrc: ["'self'", 'http:', 'https:', 'ws:', 'wss:'],
    frameSrc: ["'self'"],
    styleSrc: ["'self'", "'unsafe-inline'"],
    scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
    workerSrc: ["'self'", 'blob:']
};

app.use(helmet({
    frameguard: { action: 'sameorigin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    contentSecurityPolicy: cspEnabled ? { directives: cspDirectives, reportOnly: cspReportOnly } : false,
    hsts: isProd && hstsEnabled ? { maxAge: 15552000, includeSubDomains: true, preload: true } : false
}));

// Logging
// app.use(httpLogger);

// Rate Limiting
const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 1000,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => isBypassed()
});
app.use(limiter);

const authLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 50,
    message: { error: 'Too many auth attempts, please try again later.' },
    skip: () => isBypassed()
});
app.use('/api/auth/', authLimiter);

// Middleware
app.use(express.json());
app.use(cookieParser(process.env.COOKIE_SECRET));
if (process.env.CSRF_ENABLED === 'true') {
    if (!csrf) {
        console.warn('CSRF_ENABLED is true but csurf is not installed. CSRF protection disabled.');
    } else {
        const csrfProtection = csrf({
            cookie: {
                httpOnly: true,
                sameSite: 'lax',
                secure: isProd
            }
        });
        app.use(csrfProtection);
        app.get('/api/csrf', (req, res) => {
            res.json({ csrfToken: req.csrfToken() });
        });
        app.use((err, req, res, next) => {
            if (err.code === 'EBADCSRFTOKEN') {
                return res.status(403).json({ error: 'Invalid CSRF token' });
            }
            return next(err);
        });
    }
}
app.use(cors({
    origin: (origin, callback) => {
        // Allow no origin (e.g. curl) or listed origins
        const allowed = [
            process.env.FRONTEND_BASE_URL,
            'http://localhost:4000',
            'http://localhost',
            'https://localhost',
            'http://127.0.0.1',
            'https://127.0.0.1',
            'http://192.168.1.126',
            'http://192.168.1.126:4000'
        ];
        if (!origin || allowed.includes(origin) || origin.startsWith('http://localhost:')) {
            callback(null, true);
        } else {
            console.warn(`CORS Blocked: ${origin}`);
            callback(null, false);
        }
    },
    credentials: true
}));

// Root Route
app.get('/', (req, res) => {
    res.json({
        ok: true,
        message: 'LMS Backend v1.0 (Stabilized)',
        frontend: 'http://localhost'
    });
});

// Health Checks
app.use((req, res, next) => {
    console.log('GLOBAL DEBUG:', req.method, req.url);
    next();
});

app.get('/health', (req, res) => res.json({ status: 'ok', uptime: process.uptime() }));
app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'backend', uptime: process.uptime(), ts: Date.now() }));
app.get('/healthz', (req, res) => res.json({ ok: true }));
app.get('/readyz', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ ready: true });
    } catch (err) {
        logger.error({ err }, 'DB Not Ready');
        res.status(503).json({ ready: false });
    }
});

// App Routes
app.use('/api/auth', authRoutes);
app.use('/api/courses', courseRoutes);
app.use('/api/materials', materialRoutes);
app.use('/api/materials', materialRoutes);
app.use('/api/assignments', assignmentRoutes);
app.use('/api/admin/notifications', adminNotificationsRoutes);
app.use('/api/exam', require('./routes/exam'));
app.use('/api/proctoring', require('./routes/proctoring'));
app.use('/api/qbank', require('./routes/qbank'));
app.use('/api/exams', require('./routes/exams'));
app.use('/api/grades', require('./routes/grades'));
app.use('/api/users', require('./routes/users'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/mobile', require('./routes/mobile'));
app.use('/api/omr', require('./routes/omr'));
app.use('/api/audit-logs', require('./routes/auditLogs'));
app.use('/api/prerequisites', require('./routes/prerequisites'));
app.use('/api/courses', require('./routes/modules')); // Module routes nested under courses
app.use('/api/2fa', require('./routes/2fa')); // Two-Factor Authentication
app.use('/api/qti', require('./routes/qti')); // QTI 2.1 Import/Export
app.use('/api/scorm', require('./routes/scorm')); // SCORM 1.2/2004
app.use('/api/lti', require('./routes/lti')); // LTI 1.3
app.use('/api/xapi', require('./routes/xapi')); // xAPI/Tin Can LRS

// Session Check (Dedicated Endpoint)
app.get('/api/me', requireAuth, (req, res) => {
    // Return safe user info
    res.json({
        id: req.user.id,
        email: req.user.email,
        name: req.user.name,
        role: req.user.role,
        provider: req.user.provider
    });
});

// Mattermost Test
app.post('/api/mattermost/test-post', async (req, res) => {
    try {
        const { message } = req.body;
        const msgToSend = message || `Test message from Backend at ${new Date().toISOString()}`;
        // Reuse resolving logic or keep simple if previously refactored. 
        // For stabilization, we assume config is correct or handled in integrations/mattermost.js
        // If specific resolution logic was inline, we should keep it or import.
        // Assuming integrations/mattermost.js has postMessage.
        // And we need channel ID. 
        // Inline logic preserved for safety:
        const MM_BASE_URL = process.env.MATTERMOST_BASE_URL;
        const MM_TOKEN = process.env.MATTERMOST_TOKEN;
        const MM_CHANNEL_ID = process.env.MATTERMOST_CHANNEL_ID;
        if (MM_CHANNEL_ID) await mattermost.postMessage(MM_BASE_URL, MM_TOKEN, MM_CHANNEL_ID, msgToSend);
        res.json({ ok: true, posted: true });
    } catch (err) {
        logger.error({ err }, 'MM Test Failed');
        res.status(500).json({ ok: false, error: err.message });
    }
});

// Jitsi Room Creation (Inline in Server.js previously)
app.post('/api/jitsi/rooms', requireAuth, async (req, res) => {
    try {
        const { courseId, title, courseCode: explicitCode } = req.body;
        if (!courseId) return res.status(400).json({ error: 'Course ID or Code required' });

        // Logic (Condensed)
        let courseUuid = null;
        let cCode = null;

        // Try lookup by ID or Code
        const cRes = await pool.query(
            'SELECT id, code FROM courses WHERE id = $1 OR code = $2',
            [courseId, courseId.toUpperCase()]
        );
        if (cRes.rows.length > 0) {
            courseUuid = cRes.rows[0].id;
            cCode = cRes.rows[0].code;
        }

        if (!courseUuid) return res.status(404).json({ error: 'Course not found' });

        // RBAC
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, courseUuid]
            );
            if (enroll.rows.length === 0 || enroll.rows[0].role_in_course !== 'instructor') {
                return res.status(403).json({ error: 'Forbidden' });
            }
        }

        const id = uuidv4();
        const roomName = `Course-${cCode}-${uuidv4().substring(0, 8)}`;
        const joinUrl = `${JITSI_BASE_URL}/${roomName}`;

        await pool.query(
            'INSERT INTO live_sessions (id, room_name, course_id, course_uuid, course_code, join_url, title) VALUES ($1, $2, $3, $4, $5, $6, $7)',
            [id, roomName, courseId, courseUuid, cCode, joinUrl, title]
        );

        res.status(201).json({ id, roomName, joinUrl });

    } catch (err) {
        logger.error({ err }, 'Create Room Error');
        res.status(500).json({ error: 'Server Error' });
    }
});

app.get('/api/jitsi/rooms', async (req, res) => {
    try {
        const { courseId } = req.query;
        let query = 'SELECT * FROM live_sessions';
        let vals = [];
        if (courseId) { query += ' WHERE course_id = $1'; vals.push(courseId); }
        query += ' ORDER BY created_at DESC LIMIT 50';
        const r = await pool.query(query, vals);
        res.json(r.rows);
    } catch (e) {
        logger.error({ e }, 'List Rooms Error');
        res.status(500).json({ error: 'Error' });
    }
});

// Global Error Handler
app.use(errorHandler);

app.listen(PORT, () => {
    logger.info(`Server running on port ${PORT}`);
});
