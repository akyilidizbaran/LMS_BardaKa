const express = require('express');
const router = express.Router();
console.log('DEBUG: EXAMS ROUTE FILE LOADED');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { z } = require('zod');
const crypto = require('crypto');
const { validate } = require('../middleware/validation');
const { calculateScore } = require('../utils/autoGrader');
const minio = require('../integrations/minio');
const notifications = require('../services/notificationService');
const { v4: uuidv4 } = require('uuid');
const { logAuditEvent } = require('../services/auditLogService');
const { examStartLimiter, proctoringPresignLimiter } = require('../middleware/rateLimiters');

// Validation Schemas
const sebPolicySchema = z.object({
    allowedUrls: z.array(z.string().min(1)).optional(),
    blockedUrls: z.array(z.string().min(1)).optional(),
    allowClipboard: z.boolean().optional(),
    allowDevTools: z.boolean().optional(),
    allowPrintScreen: z.boolean().optional(),
    allowedApplications: z.array(z.string().min(1)).optional(),
    blockedApplications: z.array(z.string().min(1)).optional(),
    browserExamKey: z.string().min(1).optional()
}).optional().nullable();

const createExamSchema = z.object({
    courseId: z.string().uuid(),
    title: z.string().min(3),
    description: z.string().optional(),
    timeLimitMinutes: z.number().int().positive().optional(),
    sebRequired: z.boolean().optional(),
    proctoringRequired: z.boolean().optional(),
    sebPolicy: sebPolicySchema
});

const updateExamSchema = z.object({
    title: z.string().min(3).optional(),
    description: z.string().optional(),
    timeLimitMinutes: z.number().int().positive().optional(),
    status: z.enum(['draft', 'published']).optional(),
    sebRequired: z.boolean().optional(),
    proctoringRequired: z.boolean().optional(),
    sebPolicy: sebPolicySchema
});

const addQuestionSchema = z.object({
    qbankQuestionId: z.string().uuid(),
    points: z.number().positive().optional(),
    position: z.number().int().optional(),
    groupId: z.string().uuid().optional()
});

const createGroupSchema = z.object({
    title: z.string().min(1),
    pickCount: z.number().int().nonnegative()
});

const updateGroupSchema = z.object({
    title: z.string().min(1).optional(),
    pickCount: z.number().int().nonnegative().optional()
});

const MAX_ID_PHOTO_BYTES = parseInt(process.env.MAX_ID_PHOTO_MB || '10', 10) * 1024 * 1024;
const MAX_VIDEO_CHUNK_BYTES = parseInt(process.env.MAX_VIDEO_CHUNK_MB || '50', 10) * 1024 * 1024;

const submitExamSchema = z.object({
    answers: z.record(z.any())
});

const startExamSchema = z.object({}).passthrough().optional();

const idPhotoPresignSchema = z.object({
    fileName: z.string().min(1),
    mimeType: z.string().optional().refine((val) => !val || val.startsWith('image/'), {
        message: 'mimeType must be an image'
    }),
    sizeBytes: z.coerce.number().int().positive().max(MAX_ID_PHOTO_BYTES).optional()
});

const videoPresignSchema = z.object({
    mimeType: z.string().optional().refine((val) => !val || val.startsWith('video/'), {
        message: 'mimeType must be a video'
    }),
    sizeBytes: z.coerce.number().int().positive().max(MAX_VIDEO_CHUNK_BYTES).optional(),
    partIndex: z.coerce.number().int().nonnegative(),
    startedAt: z.string().optional(),
    endedAt: z.string().optional()
});

const DEFAULT_SEB_POLICY = {
    allowedUrls: [],
    blockedUrls: [],
    // Default to locked-down behaviour for compliance; UI can override per exam.
    allowClipboard: false,
    allowDevTools: false,
    allowPrintScreen: false,
    allowedApplications: [],
    blockedApplications: [],
    browserExamKey: null
};

const DEFAULT_PROCTORING_SUMMARY = {
    focusLossCount: 0,
    visibilityHiddenCount: 0,
    fullscreenExitCount: 0,
    copyAttemptCount: 0,
    pasteAttemptCount: 0
};

const DEFAULT_PROCTORING_DATA = {
    idPhotoKey: null,
    idPhotoUploadedAt: null,
    idPhotoStatus: null,
    videoParts: [],
    videoStatus: 'STOPPED',
    events: [],
    summary: { ...DEFAULT_PROCTORING_SUMMARY }
};

const normalizeList = (list) => {
    if (!Array.isArray(list)) return [];
    return list.map((item) => String(item).trim()).filter(Boolean);
};

const normalizeSebPolicy = (policy) => {
    if (!policy) return null;
    if (typeof policy === 'string') {
        try {
            policy = JSON.parse(policy);
        } catch (err) {
            return null;
        }
    }
    if (typeof policy !== 'object') return null;
    return {
        allowedUrls: normalizeList(policy.allowedUrls),
        blockedUrls: normalizeList(policy.blockedUrls),
        allowClipboard: policy.allowClipboard ?? DEFAULT_SEB_POLICY.allowClipboard,
        allowDevTools: policy.allowDevTools ?? DEFAULT_SEB_POLICY.allowDevTools,
        allowPrintScreen: policy.allowPrintScreen ?? DEFAULT_SEB_POLICY.allowPrintScreen,
        allowedApplications: normalizeList(policy.allowedApplications),
        blockedApplications: normalizeList(policy.blockedApplications),
        browserExamKey: policy.browserExamKey ? String(policy.browserExamKey).trim() : null
    };
};

const isSebRequired = (value) => (
    value === true
    || value === 't'
    || value === 'true'
    || value === 1
);

const isProctoringRequired = (value) => (
    value === true
    || value === 't'
    || value === 'true'
    || value === 1
);

const normalizeProctoringData = (value) => {
    if (!value) return { ...DEFAULT_PROCTORING_DATA };
    let parsed = value;
    if (typeof parsed === 'string') {
        try {
            parsed = JSON.parse(parsed);
        } catch (err) {
            return { ...DEFAULT_PROCTORING_DATA };
        }
    }
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PROCTORING_DATA };
    return {
        idPhotoKey: parsed.idPhotoKey || null,
        idPhotoUploadedAt: parsed.idPhotoUploadedAt || null,
        idPhotoStatus: parsed.idPhotoStatus || null,
        videoParts: Array.isArray(parsed.videoParts) ? parsed.videoParts : [],
        videoStatus: parsed.videoStatus || DEFAULT_PROCTORING_DATA.videoStatus,
        events: Array.isArray(parsed.events) ? parsed.events : [],
        summary: { ...DEFAULT_PROCTORING_SUMMARY, ...(parsed.summary || {}) }
    };
};

const normalizeChosenQuestions = (value) => {
    if (!value) return [];
    if (Array.isArray(value)) return value;
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
        return [];
    }
};

const shuffleArray = (arr) => {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
};

const chooseQuestionsForExam = async (examId) => {
    const res = await db.query(
        `SELECT eq.id, eq.group_id, g.pick_count
         FROM exam_questions eq
         LEFT JOIN exam_question_groups g ON eq.group_id = g.id
         WHERE eq.exam_id = $1
         ORDER BY eq.position ASC, eq.created_at ASC`,
        [examId]
    );

    const grouped = new Map();
    const ungrouped = [];

    res.rows.forEach((row) => {
        if (row.group_id && row.pick_count && row.pick_count > 0) {
            if (!grouped.has(row.group_id)) {
                grouped.set(row.group_id, { pickCount: row.pick_count, items: [] });
            }
            grouped.get(row.group_id).items.push(row.id);
        } else {
            ungrouped.push(row.id);
        }
    });

    const chosen = [];
    grouped.forEach(({ pickCount, items }) => {
        const shuffled = shuffleArray(items);
        const pick = Math.min(pickCount, shuffled.length);
        chosen.push(...shuffled.slice(0, pick));
    });
    chosen.push(...ungrouped);
    return chosen;
};

const updateAttemptProctoring = async (attemptId, updater) => {
    const currentRes = await db.query('SELECT proctoring FROM exam_attempts WHERE id = $1', [attemptId]);
    const current = normalizeProctoringData(currentRes.rows[0]?.proctoring);
    const next = updater({ ...current });
    await db.query('UPDATE exam_attempts SET proctoring = $1 WHERE id = $2', [JSON.stringify(next), attemptId]);
    return next;
};

const loadAttemptWithExam = async (attemptId) => {
    const result = await db.query(
        `SELECT ea.*, e.course_id, e.created_by, e.proctoring_required, e.title as exam_title
         FROM exam_attempts ea
         JOIN exams e ON ea.exam_id = e.id
         WHERE ea.id = $1`,
        [attemptId]
    );
    if (result.rows.length === 0) return null;
    return result.rows[0];
};

const canAccessAttempt = async (attempt, user) => {
    if (!attempt) return false;
    if (user.role === 'admin') return true;
    if (user.role === 'student') {
        return attempt.student_id === user.id;
    }
    if (user.role === 'instructor') {
        if (attempt.created_by === user.id) return true;
        const enrollRes = await db.query(
            "SELECT 1 FROM enrollments WHERE course_id = $1 AND user_id = $2 AND role_in_course = 'instructor'",
            [attempt.course_id, user.id]
        );
        return enrollRes.rows.length > 0;
    }
    return false;
};
const getBrowserExamKey = (examId, policy) => {
    if (policy?.browserExamKey) return policy.browserExamKey;
    const secret = process.env.SEB_BROWSER_EXAM_KEY_SECRET || process.env.JWT_ACCESS_SECRET || 'lms-default';
    return crypto.createHash('sha256').update(`${secret}:${examId}`).digest('hex');
};

const escapeXml = (value) => String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const plistKey = (key, value) => `<key>${escapeXml(key)}</key>${value}`;
const plistString = (value) => `<string>${escapeXml(value)}</string>`;
const plistBool = (value) => (value ? '<true/>' : '<false/>');
const plistInt = (value) => `<integer>${value}</integer>`;
const plistArray = (items) => `<array>${items.join('')}</array>`;
const plistDict = (items) => `<dict>${items.join('')}</dict>`;

const toUrlFilterRegex = (value) => {
    const trimmed = String(value || '').trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('regex:')) {
        return trimmed.slice(6).trim();
    }
    const escaped = trimmed.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return escaped;
};

const buildUrlFilterRules = (allowedUrls, blockedUrls) => {
    const rules = [];
    const pushRule = (pattern, action) => {
        const regex = toUrlFilterRegex(pattern);
        if (!regex) return;
        rules.push(plistDict([
            plistKey('action', plistInt(action)),
            plistKey('active', plistBool(true)),
            plistKey('regex', plistBool(true)),
            plistKey('rule', plistString(regex)),
            plistKey('expression', plistString(regex))
        ]));
    };

    blockedUrls.forEach((rule) => pushRule(rule, 0));
    allowedUrls.forEach((rule) => pushRule(rule, 1));
    return rules;
};

const buildApplicationList = (apps) => apps.map((app) => (
    plistDict([
        plistKey('identifier', plistString(app)),
        plistKey('title', plistString(app)),
        plistKey('executable', plistString(app))
    ])
));

const buildSebConfigXml = ({ startUrl, policy, browserExamKey, allowUploads, allowMediaCapture }) => {
    const urlRules = buildUrlFilterRules(policy.allowedUrls, policy.blockedUrls);
    const hasUrlRules = urlRules.length > 0;
    const allowedApps = buildApplicationList(policy.allowedApplications);
    const blockedApps = buildApplicationList(policy.blockedApplications);
    const hasAppRules = allowedApps.length > 0 || blockedApps.length > 0;

    const dictEntries = [
        plistKey('startURL', plistString(startUrl)),
        plistKey('allowQuit', plistBool(true)),
        plistKey('showTaskBar', plistBool(true)),
        plistKey('allowPreferencesWindow', plistBool(true)),
        plistKey('sendBrowserExamKey', plistBool(true)),
        plistKey('browserExamKey', plistString(browserExamKey)),
        ...(allowUploads ? [
            plistKey('allowUploads', plistBool(true)),
            plistKey('allowFileUploads', plistBool(true))
        ] : []),
        ...(allowMediaCapture ? [
            plistKey('enableMediaCapture', plistBool(true)),
            plistKey('allowMediaCapture', plistBool(true)),
            plistKey('enableCamera', plistBool(true)),
            plistKey('allowCamera', plistBool(true)),
            plistKey('enableVideoCapture', plistBool(true)),
            plistKey('allowVideoCapture', plistBool(true))
        ] : []),
        plistKey('URLFilterEnable', plistBool(hasUrlRules)),
        plistKey('URLFilterRules', plistArray(urlRules)),
        plistKey('allowClipboard', plistBool(policy.allowClipboard)),
        plistKey('allowDeveloperTools', plistBool(policy.allowDevTools)),
        plistKey('allowPrintScreen', plistBool(policy.allowPrintScreen)),
        plistKey('allowScreenCapture', plistBool(policy.allowPrintScreen))
    ];

    if (hasAppRules) {
        dictEntries.push(plistKey('allowSwitchToApplications', plistBool(false)));
    }
    if (allowedApps.length > 0) {
        dictEntries.push(plistKey('permittedApplications', plistArray(allowedApps)));
    }
    if (blockedApps.length > 0) {
        dictEntries.push(plistKey('prohibitedApplications', plistArray(blockedApps)));
    }

    return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${dictEntries.join('\n')}
</dict>
</plist>`;
};

const validateBrowserExamKey = (req, examId, policy) => {
    const headerCandidates = [
        req.headers['x-safeexambrowser-browserexamkey'],
        req.headers['x-safeexambrowser-browserexamkeyhash']
    ].filter(Boolean);

    if (headerCandidates.length === 0) {
        return { ok: true, enforced: false };
    }

    const browserExamKey = getBrowserExamKey(examId, policy);
    const hash = crypto.createHash('sha256').update(browserExamKey).digest('hex');
    const hashBase64 = crypto.createHash('sha256').update(browserExamKey).digest('base64');

    const matches = headerCandidates.some((value) => {
        const val = String(value).trim();
        return val === browserExamKey || val === hash || val === hashBase64;
    });

    return { ok: matches, enforced: true };
};

const checkExamAccess = async (req, res, next) => {
    try {
        const examId = req.params.id;
        if (!examId) return res.status(400).json({ error: 'Exam id required' });

        const examRes = await db.query('SELECT * FROM exams WHERE id = $1', [examId]);
        if (examRes.rows.length === 0) return res.status(404).json({ error: 'Exam not found' });
        const exam = examRes.rows[0];

        if (req.user.role === 'admin') {
            req.exam = exam;
            return next();
        }

        if (req.user.role === 'instructor') {
            const enrollCheck = await db.query(
                "SELECT 1 FROM enrollments WHERE course_id = $1 AND user_id = $2 AND role_in_course = 'instructor'",
                [exam.course_id, req.user.id]
            );
            if (enrollCheck.rows.length === 0 && exam.created_by !== req.user.id) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            req.exam = exam;
            return next();
        }

        const enrollCheck = await db.query(
            'SELECT 1 FROM enrollments WHERE course_id = $1 AND user_id = $2',
            [exam.course_id, req.user.id]
        );
        if (enrollCheck.rows.length === 0) return res.status(403).json({ error: 'Forbidden' });
        if (exam.status !== 'published') return res.status(403).json({ error: 'Exam not published' });

        req.exam = exam;
        return next();
    } catch (err) {
        console.error('Exam access error:', err);
        return res.status(500).json({ error: 'Server Error' });
    }
};

// Routes

// GET /api/exams/attempts/pending-grading (Global Dashboard)
router.get('/attempts/pending-grading', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const userId = req.user.id;
        const role = req.user.role;

        // Query: Join attempts -> exams -> courses -> users (student)
        // Filter: grading_status = 'pending'
        // Access: If instructor, exam.created_by = userId

        // Note: We might want attempts where status IS submitted, but grading_status IS pending.
        // Some logic might mark in_progress as pending? No, submit handler sets it.

        let query = `
            SELECT 
                ea.id as attempt_id,
                ea.exam_id,
                ea.student_id,
                ea.submitted_at,
                ea.status as attempt_status,
                ea.grading_status,
                e.title as exam_title,
                e.course_id,
                c.code as course_code,
                c.title as course_title,
                u.name as student_name,
                u.email as student_email
            FROM exam_attempts ea
            JOIN exams e ON ea.exam_id = e.id
            JOIN courses c ON e.course_id = c.id
            JOIN users u ON ea.student_id = u.id
            WHERE ea.grading_status = 'pending' AND ea.status = 'submitted'
        `;

        const params = [];

        if (role === 'instructor') {
            query += ` AND e.created_by = $1`;
            params.push(userId);
        }

        query += ` ORDER BY ea.submitted_at ASC`; // Oldest first (FIFO grading)

        const result = await db.query(query, params);
        res.json(result.rows);

    } catch (err) {
        console.error('Pending Grading Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/exams?courseId=...
router.get('/', requireAuth, async (req, res) => {
    try {
        const { courseId } = req.query;
        if (!courseId) return res.status(400).json({ error: 'courseId required' });

        const userId = req.user.id;
        const role = req.user.role;
        let query = `SELECT * FROM exams WHERE course_id = $1`;
        const params = [courseId];

        // Access Control Filter
        if (role === 'student') {
            query += ` AND status = 'published'`;
            // Must verify enrollment? technically UI handles it, but API should ideally check.
            // For list, we can rely on course page context or verification on retrieval.
            // But let's verify enrollment to be safe.
            const enrollCheck = await db.query('SELECT 1 FROM enrollments WHERE course_id = $1 AND user_id = $2', [courseId, userId]);
            if (enrollCheck.rows.length === 0) return res.json([]); // Return empty if not enrolled
        } else if (role === 'instructor') {
            // Must be enrolled as instructor
            const enrollCheck = await db.query("SELECT 1 FROM enrollments WHERE course_id = $1 AND user_id = $2 AND role_in_course = 'instructor'", [courseId, userId]);
            // If not enrolled, maybe allow if admin? No, this is instructor block.
            // If not enrolled, return empty or error? Empty seems safer for list.
            if (enrollCheck.rows.length === 0 && role !== 'admin') {
                // Check if created_by matches (backup)
                // But sticking to strict enrollment rule.
                return res.json([]);
            }
        }

        query += ` ORDER BY created_at DESC`;

        const result = await db.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('List Exams Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/exams
router.post('/', requireAuth, validate(createExamSchema), async (req, res) => {
    const { courseId, title, description, timeLimitMinutes, sebPolicy } = req.body;
    const userId = req.user.id;

    console.log(`[ExamDebug] Creating Exam. User: ${userId}, Course: ${courseId}, Role: ${req.user.role}`);

    // RBAC: Admin or Instructor enrolled in course
    if (req.user.role !== 'admin') {
        const enrollCheck = await db.query(
            "SELECT 1 FROM enrollments WHERE course_id = $1 AND user_id = $2 AND role_in_course = 'instructor'",
            [courseId, userId]
        );
        console.log(`[ExamDebug] Enrollment Check Rows: ${enrollCheck.rows.length}`);
        if (enrollCheck.rows.length === 0) {
            return res.status(403).json({ error: 'Forbidden: Must be enrolled as instructor' });
        }
    }

    try {
        const normalizedPolicy = normalizeSebPolicy(sebPolicy);
        const result = await db.query(
            `INSERT INTO exams (course_id, title, description, time_limit_minutes, seb_required, proctoring_required, created_by, status, seb_policy)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8)
             RETURNING *`,
            [
                courseId,
                title,
                description,
                timeLimitMinutes,
                req.body.sebRequired || false,
                req.body.proctoringRequired || false,
                userId,
                normalizedPolicy ? JSON.stringify(normalizedPolicy) : null
            ]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Create Exam Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET Single Exam
router.get('/:id', requireAuth, checkExamAccess, async (req, res) => {
    // req.exam is populated by middleware if exists
    res.json(req.exam);
});

// PATCH Exam
router.patch('/:id', requireAuth, checkExamAccess, validate(updateExamSchema), async (req, res) => {
    // RBAC: checkExamAccess allows students for GET, but we need Write access here.
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    const { title, description, timeLimitMinutes, status, sebRequired, proctoringRequired, sebPolicy } = req.body;

    let currentExam = req.exam;
    // Logic: CANNOT update title/description if published? Or allow?
    // User requirement: "Update exam (title in draft, status)"
    // So if status is published, maybe block title edit?
    // Let's implement permissive for now unless strict requested.
    // "title in draft" hints at restriction.

    try {
        if (!currentExam) {
            const examRes = await db.query('SELECT * FROM exams WHERE id = $1', [req.params.id]);
            if (examRes.rows.length === 0) return res.status(404).json({ error: 'Exam not found' });
            currentExam = examRes.rows[0];
        }
    } catch (err) {
        console.error('Update Exam Load Error:', err);
        return res.status(500).json({ error: 'Server Error' });
    }

    const currentStatus = currentExam.status;
    const currentPublishedAt = currentExam.published_at;
    if (currentStatus === 'published' && title) {
        // If strict: return res.status(400).json({ error: 'Cannot edit title of published exam' });
    }

    const isPublishing = status === 'published' && currentStatus !== 'published';
    const shouldSetPublishedAt = isPublishing && !currentPublishedAt;

    try {
        const fields = [];
        const values = [];
        let idx = 1;

        if (title !== undefined) { fields.push(`title = $${idx++}`); values.push(title); }
        if (description !== undefined) { fields.push(`description = $${idx++}`); values.push(description); }
        if (timeLimitMinutes !== undefined) { fields.push(`time_limit_minutes = $${idx++}`); values.push(timeLimitMinutes); }
        if (status !== undefined) { fields.push(`status = $${idx++}`); values.push(status); }
        if (sebRequired !== undefined) { fields.push(`seb_required = $${idx++}`); values.push(sebRequired); }
        if (proctoringRequired !== undefined) { fields.push(`proctoring_required = $${idx++}`); values.push(proctoringRequired); }
        if (sebPolicy !== undefined) {
            const normalizedPolicy = normalizeSebPolicy(sebPolicy);
            fields.push(`seb_policy = $${idx++}`);
            values.push(normalizedPolicy ? JSON.stringify(normalizedPolicy) : null);
        }
        if (shouldSetPublishedAt) { fields.push('published_at = NOW()'); }

        if (fields.length === 0) return res.json(currentExam);

        values.push(req.params.id);
        const result = await db.query(
            `UPDATE exams SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${idx} RETURNING *`,
            values
        );

        if (shouldSetPublishedAt) {
            notifications.notifyExamPublished(result.rows[0].id);
        }

        if (isPublishing) {
            await logAuditEvent({
                actorUserId: req.user.id,
                actorRole: req.user.role,
                actionType: 'EXAM_PUBLISHED',
                entityType: 'EXAM',
                entityId: req.params.id,
                req,
                meta: { courseId: currentExam.course_id }
            });
        }
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Update Exam Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// DELETE Exam
router.delete('/:id', requireAuth, checkExamAccess, async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    try {
        await db.query('DELETE FROM exams WHERE id = $1', [req.params.id]);
        res.json({ message: 'Exam deleted' });
    } catch (err) {
        console.error('Delete Exam Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// --- Question Groups (Random Pools) ---
router.get('/:id/question-groups', requireAuth, checkExamAccess, async (req, res) => {
    try {
        const result = await db.query(
            'SELECT * FROM exam_question_groups WHERE exam_id = $1 ORDER BY created_at ASC',
            [req.params.id]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('List Question Groups Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

router.post('/:id/question-groups', requireAuth, checkExamAccess, validate(createGroupSchema), async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });
    const { title, pickCount } = req.body;
    try {
        const result = await db.query(
            `INSERT INTO exam_question_groups (exam_id, title, pick_count)
             VALUES ($1, $2, $3)
             RETURNING *`,
            [req.params.id, title, pickCount]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Create Question Group Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

router.patch('/:id/question-groups/:groupId', requireAuth, checkExamAccess, validate(updateGroupSchema), async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });
    const { title, pickCount } = req.body;
    const fields = [];
    const values = [];
    let idx = 1;
    if (title !== undefined) { fields.push(`title = $${idx++}`); values.push(title); }
    if (pickCount !== undefined) { fields.push(`pick_count = $${idx++}`); values.push(pickCount); }
    if (fields.length === 0) return res.status(400).json({ error: 'No fields to update' });

    values.push(req.params.groupId, req.params.id);
    try {
        const result = await db.query(
            `UPDATE exam_question_groups
             SET ${fields.join(', ')}, created_at = created_at
             WHERE id = $${idx++} AND exam_id = $${idx}
             RETURNING *`,
            values
        );
        if (result.rowCount === 0) return res.status(404).json({ error: 'Group not found' });
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Update Question Group Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

router.delete('/:id/question-groups/:groupId', requireAuth, checkExamAccess, async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });
    try {
        await db.query('UPDATE exam_questions SET group_id = NULL WHERE group_id = $1', [req.params.groupId]);
        const result = await db.query(
            'DELETE FROM exam_question_groups WHERE id = $1 AND exam_id = $2 RETURNING id',
            [req.params.groupId, req.params.id]
        );
        if (result.rowCount === 0) return res.status(404).json({ error: 'Group not found' });
        res.json({ message: 'Group deleted' });
    } catch (err) {
        console.error('Delete Question Group Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// --- Questions Linking ---

// GET Questions
router.get('/:id/questions', requireAuth, checkExamAccess, async (req, res) => {
    try {
        // Join with Question Bank to get details
        const query = `
            SELECT eq.*, qb.prompt, qb.type, qb.difficulty, qb.choices_json 
            FROM exam_questions eq
            JOIN question_bank_questions qb ON eq.qbank_question_id = qb.id
            WHERE eq.exam_id = $1
            ORDER BY eq.position ASC, eq.created_at ASC
        `;
        const result = await db.query(query, [req.params.id]);
        res.json(result.rows);
    } catch (err) {
        console.error('Get Exam Questions Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST Add Question
router.post('/:id/questions', requireAuth, checkExamAccess, validate(addQuestionSchema), async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    const { qbankQuestionId, points, position, groupId } = req.body;

    // Check if duplicate? UNIQUE constraint handles it (returns 500 or 409 depending on handler).
    // Let's try/catch for 409.

    try {
        const result = await db.query(
            `INSERT INTO exam_questions (exam_id, qbank_question_id, points, position, group_id)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *`,
            [req.params.id, qbankQuestionId, points || 1, position || 0, groupId || null]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') { // Unique violation
            return res.status(409).json({ error: 'Question already added to exam' });
        }
        console.error('Add Exam Question Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// DELETE Remove Question
router.delete('/:id/questions/:qid', requireAuth, checkExamAccess, async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    try {
        // qid can be the exam_questions.id OR qbank_question_id?
        // API spec says :qid. Let's assume qbank_question_id for ease, or pivot id?
        // Spec usually implies resource ID. But user might send QBank ID.
        // Let's support deleting by the pivot ID (exam_questions.id) OR QBank ID.
        // Or simpler: specific route /questions/:examQuestionId.
        // User request: /api/exams/:id/questions/:qid.
        // Let's assume :qid is qbank_question_id for friendly usage.

        const { qid } = req.params;
        // Try deleting where qbank_question_id matches AND exam_id matches
        const result = await db.query(
            'DELETE FROM exam_questions WHERE exam_id = $1 AND qbank_question_id = $2 RETURNING *',
            [req.params.id, qid]
        );

        // If not found, maybe it was the pivot ID?
        // For robustness, if row count 0, try deleting by pivot ID?
        // Nah, strict is better. QBank ID is unique per exam.

        if (result.rowCount === 0) {
            // Try pivot ID
            const pivotRes = await db.query(
                'DELETE FROM exam_questions WHERE exam_id = $1 AND id = $2 RETURNING *',
                [req.params.id, qid]
            );
            if (pivotRes.rowCount === 0) return res.status(404).json({ error: 'Question link not found' });
        }

        res.json({ message: 'Question removed' });
    } catch (err) {
        console.error('Remove Question Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// --- Student Exam Taking ---

// POST Start Attempt
router.post('/:id/start', requireAuth, checkExamAccess, examStartLimiter, validate(startExamSchema), async (req, res) => {
    console.log('DEBUG: START EXAM ENDPOINT HIT', req.params.id);
    console.log('DEBUG: CP1 - Check Role');
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Only students can take exams' });

    console.log('DEBUG: CP2 - Check SEB');
    if (req.exam && isSebRequired(req.exam.seb_required)) {
        console.log('DEBUG: CP3 - SEB Logic');
        const ua = (req.headers['user-agent'] || '').toLowerCase();
        // Mobile app bypass: Expo/React Native apps skip SEB
        const isMobileApp = ua.includes('expo') || ua.includes('okhttp') ||
            ua.includes('react-native') || req.headers['x-lms-mobile'] === '1';
        if (isMobileApp) {
            console.log('DEBUG: CP3.5 - Mobile App Bypass');
        } else {
            const isSebUa = ua.includes('safeexambrowser') || ua.includes('seb');
            const isSebHeader = req.headers['x-safeexambrowser'] === '1';
            if (!isSebUa && !isSebHeader) {
                console.log('DEBUG: CP4 - SEB Fail');
                return res.status(403).json({ error: 'This exam requires Safe Exam Browser (SEB).', code: 'SEB_REQUIRED' });
            }
            const policy = normalizeSebPolicy(req.exam.seb_policy) || { ...DEFAULT_SEB_POLICY };
            const keyCheck = validateBrowserExamKey(req, req.exam.id, policy);
            if (!keyCheck.ok) {
                return res.status(403).json({ error: 'SEB Browser Exam Key mismatch.' });
            }
        }
    }

    console.log('DEBUG: CP5 - Enter Try');
    try {
        console.log('DEBUG: CP6 - Query Existing');
        const existing = await db.query(
            `SELECT * FROM exam_attempts
             WHERE exam_id = $1 AND student_id = $2
             ORDER BY started_at DESC NULLS LAST
             LIMIT 1`,
            [req.params.id, req.user.id]
        );
        if (existing.rows.length > 0) {
            const attempt = existing.rows[0];
            let chosenQuestions = normalizeChosenQuestions(attempt.chosen_questions);
            if (!chosenQuestions || chosenQuestions.length === 0) {
                chosenQuestions = await chooseQuestionsForExam(req.params.id);
                await db.query('UPDATE exam_attempts SET chosen_questions = $1 WHERE id = $2', [JSON.stringify(chosenQuestions), attempt.id]);
                attempt.chosen_questions = chosenQuestions;
            }
            console.log('DEBUG: CP7 - Return Existing');
            return res.json(attempt);
        }

        console.log('DEBUG: CP8 - Insert New');
        const chosenQuestions = await chooseQuestionsForExam(req.params.id);
        const result = await db.query(
            `INSERT INTO exam_attempts (exam_id, student_id, status, chosen_questions)
             VALUES ($1, $2, 'in_progress', $3)
             RETURNING *`,
            [req.params.id, req.user.id, JSON.stringify(chosenQuestions)]
        );
        console.log('DEBUG: CP9 - Success');
        const attempt = result.rows[0];
        res.status(201).json(attempt);
        notifications.notifyExamStarted(attempt.id);
    } catch (err) {
        console.log('DEBUG: CP10 - Catch Block');
        console.error('Start Exam Error:', err);
        res.status(500).json({
            error: 'Server Error START_ENDPOINT',
            msg: err.message,
            stack: err.stack,
            paramsId: req.params.id,
            userId: req.user ? req.user.id : 'NO_USER'
        });
    }
});

// GET Take Exam (Questions without answers)
router.get('/:id/take', requireAuth, checkExamAccess, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'For students only' });

    // Load latest attempt to respect chosen_questions (random pools)
    let attempt = null;
    try {
        const attRes = await db.query(
            `SELECT * FROM exam_attempts
             WHERE exam_id = $1 AND student_id = $2
             ORDER BY started_at DESC NULLS LAST
             LIMIT 1`,
            [req.params.id, req.user.id]
        );
        if (attRes.rows.length === 0) {
            return res.status(400).json({ error: 'Exam not started' });
        }
        attempt = attRes.rows[0];
    } catch (err) {
        console.error('Take Exam Load Attempt Error:', err);
        return res.status(500).json({ error: 'Server Error' });
    }

    // SEB Enforcement
    if (isSebRequired(req.exam.seb_required)) {
        const ua = (req.headers['user-agent'] || '').toLowerCase();
        const isSebUa = ua.includes('safeexambrowser') || ua.includes('seb');
        const isSebHeader = req.headers['x-safeexambrowser'] === '1';
        if (!isSebUa && !isSebHeader) {
            return res.status(403).json({ error: 'This exam requires Safe Exam Browser (SEB).', code: 'SEB_REQUIRED' });
        }
        const policy = normalizeSebPolicy(req.exam.seb_policy) || { ...DEFAULT_SEB_POLICY };
        const keyCheck = validateBrowserExamKey(req, req.exam.id, policy);
        if (!keyCheck.ok) {
            return res.status(403).json({ error: 'SEB Browser Exam Key mismatch.' });
        }
    }

    if (isProctoringRequired(req.exam.proctoring_required)) {
        await db.query(
            `SELECT 1 FROM exam_attempts
             WHERE exam_id = $1 AND student_id = $2
             ORDER BY started_at DESC NULLS LAST
             LIMIT 1`,
            [req.params.id, req.user.id]
        );
    }

    try {
        // Return Exam + Questions (No Answer Key)
        const exam = req.exam;
        const chosenQuestions = normalizeChosenQuestions(attempt.chosen_questions);
        const params = [req.params.id];
        let filterClause = '';
        if (chosenQuestions.length > 0) {
            filterClause = ' AND eq.id = ANY($2::uuid[])';
            params.push(chosenQuestions);
        }

        const qRes = await db.query(`
            SELECT eq.id as link_id, eq.qbank_question_id, eq.points, eq.position,
                   qb.prompt, qb.type, qb.choices_json, qb.config
            FROM exam_questions eq
            JOIN question_bank_questions qb ON eq.qbank_question_id = qb.id
            WHERE eq.exam_id = $1 ${filterClause}
            ORDER BY eq.position ASC
        `, params);

        res.json({
            exam: { title: exam.title, timeLimit: exam.time_limit_minutes },
            questions: qRes.rows
        });
    } catch (err) {
        console.error('Take Exam Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/exams/:id/upload-url
router.post('/:id/upload-url', requireAuth, checkExamAccess, async (req, res) => {
    try {
        const { fileName, mimeType } = req.body;
        if (!fileName) return res.status(400).json({ error: 'fileName required' });

        const safeName = fileName.replace(/[^a-zA-Z0-9.-]/g, '_');
        const key = `exams/${req.params.id}/${req.user.id}/${uuidv4()}-${safeName}`;

        const uploadUrl = await minio.getPresignedUploadUrl(key, mimeType || 'application/octet-stream');
        res.json({ uploadUrl, key });
    } catch (err) {
        console.error('Upload URL Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/exams/attempts/:attemptId/download-url
router.get('/attempts/:attemptId/download-url', requireAuth, async (req, res) => {
    try {
        const { attemptId } = req.params;
        const { key } = req.query;
        if (!key) return res.status(400).json({ error: 'key required' });

        // Verify Attempt & Access
        const attRes = await db.query('SELECT * FROM exam_attempts WHERE id = $1', [attemptId]);
        if (attRes.rows.length === 0) return res.status(404).json({ error: 'Attempt not found' });
        const attempt = attRes.rows[0];

        // Access Check
        if (req.user.role === 'student' && attempt.student_id !== req.user.id) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (req.user.role === 'instructor') {
            // Check if instructor for course
            const examRes = await db.query('SELECT course_id FROM exams WHERE id = $1', [attempt.exam_id]);
            if (examRes.rows.length > 0) {
                const enroll = await db.query(
                    'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                    [req.user.id, examRes.rows[0].course_id]
                );
                if (enroll.rows.length === 0 || enroll.rows[0].role_in_course !== 'instructor') {
                    // Also check if creator?
                    const examCreator = await db.query('SELECT created_by FROM exams WHERE id = $1', [attempt.exam_id]);
                    if (examCreator.rows[0]?.created_by !== req.user.id) {
                        return res.status(403).json({ error: 'Forbidden' });
                    }
                }
            }
        }

        const downloadUrl = await minio.getPresignedDownloadUrl(key);
        res.json({ downloadUrl });
    } catch (err) {
        console.error('Download URL Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/exams/attempts/:attemptId/proctoring/id-photo/presign
router.post('/attempts/:attemptId/proctoring/id-photo/presign', requireAuth, proctoringPresignLimiter, validate(idPhotoPresignSchema), async (req, res) => {
    try {
        if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });

        const { attemptId } = req.params;
        const { fileName, mimeType, sizeBytes } = req.body || {};

        const attempt = await loadAttemptWithExam(attemptId);
        if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
        if (attempt.student_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
        if (!isProctoringRequired(attempt.proctoring_required)) {
            return res.status(400).json({ error: 'Proctoring not required for this exam' });
        }

        const objectKey = `proctoring/${attemptId}/id_photo/${uuidv4()}.jpg`;
        const contentType = mimeType || 'image/jpeg';
        const uploadUrl = await minio.getPresignedUploadUrl(objectKey, contentType);

        await updateAttemptProctoring(attemptId, (current) => ({
            ...current,
            idPhotoKey: objectKey,
            idPhotoUploadedAt: new Date().toISOString(),
            idPhotoStatus: 'RECEIVED'
        }));

        await logAuditEvent({
            actorUserId: req.user.id,
            actorRole: req.user.role,
            actionType: 'PROCTORING_ASSET_UPLOADED',
            entityType: 'EXAM_ATTEMPT',
            entityId: attemptId,
            req,
            meta: { type: 'id_photo', key: objectKey, sizeBytes }
        });

        res.json({ uploadUrl, key: objectKey, sizeBytes });
    } catch (err) {
        console.error('Proctoring ID Presign Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/exams/attempts/:attemptId/proctoring/video/presign
router.post('/attempts/:attemptId/proctoring/video/presign', requireAuth, proctoringPresignLimiter, validate(videoPresignSchema), async (req, res) => {
    try {
        if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });

        const { attemptId } = req.params;
        const { mimeType, sizeBytes, partIndex, startedAt, endedAt } = req.body || {};

        const attempt = await loadAttemptWithExam(attemptId);
        if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
        if (attempt.student_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
        if (!isProctoringRequired(attempt.proctoring_required)) {
            return res.status(400).json({ error: 'Proctoring not required for this exam' });
        }

        const safeMime = mimeType || 'video/webm';
        const ext = safeMime.includes('mp4') ? 'mp4' : 'webm';
        const stamp = Date.now();
        const objectKey = `proctoring/${attemptId}/video_chunks/${stamp}_${partIndex}.${ext}`;
        const uploadUrl = await minio.getPresignedUploadUrl(objectKey, safeMime);

        await updateAttemptProctoring(attemptId, (current) => {
            const nextParts = Array.isArray(current.videoParts) ? [...current.videoParts] : [];
            nextParts.push({
                key: objectKey,
                startedAt: startedAt || null,
                endedAt: endedAt || null,
                sizeBytes: sizeBytes || null,
                mimeType: safeMime,
                partIndex
            });
            return {
                ...current,
                videoStatus: 'RECORDING',
                videoParts: nextParts
            };
        });

        await logAuditEvent({
            actorUserId: req.user.id,
            actorRole: req.user.role,
            actionType: 'PROCTORING_ASSET_UPLOADED',
            entityType: 'EXAM_ATTEMPT',
            entityId: attemptId,
            req,
            meta: { type: 'video_chunk', key: objectKey, sizeBytes, partIndex }
        });

        res.json({ uploadUrl, key: objectKey });
    } catch (err) {
        console.error('Proctoring Video Presign Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/exams/attempts/:attemptId/proctoring/event
router.post('/attempts/:attemptId/proctoring/event', requireAuth, async (req, res) => {
    try {
        if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });

        const { attemptId } = req.params;
        const { type, at, meta } = req.body || {};
        const allowed = new Set(['FOCUS_LOST', 'VISIBILITY_HIDDEN', 'FULLSCREEN_EXIT', 'COPY_ATTEMPT', 'PASTE_ATTEMPT']);
        if (!type || !allowed.has(type)) {
            return res.status(400).json({ error: 'Invalid event type' });
        }

        const attempt = await loadAttemptWithExam(attemptId);
        if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
        if (attempt.student_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
        if (!isProctoringRequired(attempt.proctoring_required)) {
            return res.status(400).json({ error: 'Proctoring not required for this exam' });
        }

        await updateAttemptProctoring(attemptId, (current) => {
            const nextEvents = Array.isArray(current.events) ? [...current.events] : [];
            nextEvents.push({
                type,
                at: at || new Date().toISOString(),
                meta: meta || {}
            });

            const summary = { ...current.summary };
            if (type === 'FOCUS_LOST') summary.focusLossCount += 1;
            if (type === 'VISIBILITY_HIDDEN') summary.visibilityHiddenCount += 1;
            if (type === 'FULLSCREEN_EXIT') summary.fullscreenExitCount += 1;
            if (type === 'COPY_ATTEMPT') summary.copyAttemptCount += 1;
            if (type === 'PASTE_ATTEMPT') summary.pasteAttemptCount += 1;

            return {
                ...current,
                events: nextEvents,
                summary
            };
        });

        res.json({ ok: true });
    } catch (err) {
        console.error('Proctoring Event Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/exams/attempts/:attemptId/proctoring/report
router.get('/attempts/:attemptId/proctoring/report', requireAuth, async (req, res) => {
    try {
        if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

        const { attemptId } = req.params;
        const attempt = await loadAttemptWithExam(attemptId);
        if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
        const canAccess = await canAccessAttempt(attempt, req.user);
        if (!canAccess) return res.status(403).json({ error: 'Forbidden' });

        const userRes = await db.query('SELECT name, email FROM users WHERE id = $1', [attempt.student_id]);
        const student = userRes.rows[0] || {};

        const proctoring = normalizeProctoringData(attempt.proctoring);
        const idPhotoUrl = proctoring.idPhotoKey
            ? await minio.getPresignedDownloadUrl(proctoring.idPhotoKey)
            : null;

        const videoParts = await Promise.all((proctoring.videoParts || []).map(async (part) => ({
            ...part,
            downloadUrl: part.key ? await minio.getPresignedDownloadUrl(part.key) : null
        })));

        res.json({
            attempt: {
                id: attempt.id,
                examId: attempt.exam_id,
                examTitle: attempt.exam_title,
                studentId: attempt.student_id,
                studentName: student.name || null,
                studentEmail: student.email || null,
                status: attempt.status,
                startedAt: attempt.started_at,
                submittedAt: attempt.submitted_at,
                score: attempt.score,
                maxScore: attempt.max_score
            },
            proctoring: {
                ...proctoring,
                idPhotoUrl,
                videoParts
            }
        });
    } catch (err) {
        console.error('Proctoring Report Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST Submit Exam
router.post('/:id/submit', requireAuth, checkExamAccess, validate(submitExamSchema), async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'For students only' });

    // SEB Enforcement
    if (isSebRequired(req.exam.seb_required)) {
        const ua = (req.headers['user-agent'] || '').toLowerCase();
        const isSebUa = ua.includes('safeexambrowser') || ua.includes('seb');
        const isSebHeader = req.headers['x-safeexambrowser'] === '1';
        if (!isSebUa && !isSebHeader) {
            return res.status(403).json({ error: 'This exam requires Safe Exam Browser (SEB).', code: 'SEB_REQUIRED' });
        }
        const policy = normalizeSebPolicy(req.exam.seb_policy) || { ...DEFAULT_SEB_POLICY };
        const keyCheck = validateBrowserExamKey(req, req.exam.id, policy);
        if (!keyCheck.ok) {
            return res.status(403).json({ error: 'SEB Browser Exam Key mismatch.' });
        }
    }

    // Expect body: { answers: { [qbank_question_id]: selected_key } }
    const { answers } = req.body; // map or array

    try {
        // 1. Get Attempt
        const attRes = await db.query(
            'SELECT * FROM exam_attempts WHERE exam_id = $1 AND student_id = $2',
            [req.params.id, req.user.id] // should verify status?
        );
        if (attRes.rows.length === 0) return res.status(400).json({ error: 'Exam not started' });
        const attempt = attRes.rows[0];
        if (attempt.status === 'submitted') return res.status(400).json({ error: 'Already submitted' });

        // 2. Get Questions + Correct Answers + Type
        const qRes = await db.query(`
            SELECT eq.qbank_question_id, eq.points, qb.answer_json, qb.type, qb.config
            FROM exam_questions eq
            JOIN question_bank_questions qb ON eq.qbank_question_id = qb.id
            WHERE eq.exam_id = $1
        `, [req.params.id]);

        let totalScore = 0;
        let maxScore = 0;
        const answerInserts = [];
        let hasPending = false;

        // 3. Grade
        for (const q of qRes.rows) {
            const qId = q.qbank_question_id;
            const points = parseFloat(q.points);
            maxScore += points;

            // User Answer Normalized
            // If type=text/long_answer/code/file, answers[qId] might be string or obj.
            // calculateScore expects raw data. 
            // We need to extract 'answer_text' etc for storage.

            const rawAnswer = answers[qId]; // The raw payload for this question

            // Auto-Grade
            const result = calculateScore(q, rawAnswer);

            // Check manual types
            if (['long_answer', 'text', 'file_upload', 'code'].includes(q.type)) {
                hasPending = true;
                result.isCorrect = false; // Pending manual grade
                result.score = 0;
            }

            const pointsAwarded = result.score * points; // score is ratio 0..1
            totalScore += pointsAwarded;

            // Determine separate storage fields based on type/payload
            let selectedKey = null;
            let answerText = null;
            let answerData = null;

            if (q.type === 'mcq' || q.type === 'mcq_single' || q.type === 'true_false') {
                selectedKey = typeof rawAnswer === 'string' ? rawAnswer : JSON.stringify(rawAnswer);
            } else if (q.type === 'mcq_multi') {
                // Store array as JSON in answer_data (or selected_key if column allows, typically key is singular)
                // Let's use answer_data for complex
                answerData = JSON.stringify(rawAnswer);
            } else if (['short_answer', 'long_answer', 'text', 'code'].includes(q.type)) {
                answerText = typeof rawAnswer === 'string' ? rawAnswer : JSON.stringify(rawAnswer);
            } else if (q.type === 'file_upload') {
                // Expecting { key: "...", url: "..." } or similar
                answerData = typeof rawAnswer === 'object' ? JSON.stringify(rawAnswer) : rawAnswer;
            } else {
                // Matching, Ordering, Hotspot -> Store in answer_data
                answerData = typeof rawAnswer === 'object' ? JSON.stringify(rawAnswer) : String(rawAnswer);
            }

            // Prepare Insert
            answerInserts.push({
                qbank_question_id: qId,
                selected_key: selectedKey,
                answer_text: answerText,
                answer_data: answerData,
                is_correct: result.isCorrect,
                points_awarded: pointsAwarded
            });
        }

        // Determine Grading Status
        const gradingStatus = hasPending ? 'pending' : 'graded';

        // 4. Update Attempt
        await db.query(
            'UPDATE exam_attempts SET status = $1, grading_status = $2, submitted_at = NOW(), score = $3, max_score = $4 WHERE id = $5',
            ['submitted', gradingStatus, totalScore, maxScore, attempt.id]
        );

        // 5. Insert Answers
        for (const ans of answerInserts) {
            await db.query(
                `INSERT INTO exam_attempt_answers (attempt_id, qbank_question_id, selected_key, answer_text, answer_data, is_correct, points_awarded)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [attempt.id, ans.qbank_question_id, ans.selected_key, ans.answer_text, ans.answer_data, ans.is_correct, ans.points_awarded]
            );
        }

        // 6. Gradebook Integration
        // Upsert Grade
        // graded_by is null (system)
        await db.query(`
            INSERT INTO grades (course_id, student_id, source_type, source_id, score, max_score, graded_by)
            VALUES ($1, $2, 'exam', $3, $4, $5, NULL)
            ON CONFLICT (course_id, student_id, source_type, source_id) WHERE source_id IS NOT NULL 
            DO UPDATE SET score = EXCLUDED.score, max_score = EXCLUDED.max_score, updated_at = NOW()
        `, [req.exam.course_id, req.user.id, req.params.id, totalScore, maxScore]);

        if (gradingStatus === 'graded') {
            notifications.notifyExamGraded(attempt.id);
        }

        if (isProctoringRequired(req.exam.proctoring_required)) {
            await updateAttemptProctoring(attempt.id, (current) => ({
                ...current,
                videoStatus: 'STOPPED',
                summary: {
                    ...current.summary,
                    completedAt: new Date().toISOString()
                }
            }));
        }

        res.json({ message: 'Exam submitted', score: totalScore, maxScore, status: gradingStatus });

    } catch (err) {
        console.error('Submit Exam Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET Result
router.get('/:id/result', requireAuth, checkExamAccess, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'For students only' });

    try {
        const attRes = await db.query(
            'SELECT * FROM exam_attempts WHERE exam_id = $1 AND student_id = $2',
            [req.params.id, req.user.id]
        );
        if (attRes.rows.length === 0) return res.status(404).json({ error: 'No attempt found' });

        res.json(attRes.rows[0]);
    } catch (err) {
        console.error('Get Result Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET SEB Config for Exam
router.get('/:id/config.seb', requireAuth, checkExamAccess, async (req, res) => {
    // Generate Handoff Token (short-lived)
    const jwt = require('jsonwebtoken');
    const secret = process.env.JWT_ACCESS_SECRET;
    const handoffToken = jwt.sign(
        { id: req.user.id, type: 'seb-handoff' },
        secret,
        { expiresIn: '5m' }
    );

    // Generate SEB Config XML
    const frontendUrl = process.env.FRONTEND_BASE_URL || 'http://localhost';
    // Append token to startURL so frontend can grab it and auto-login
    const startUrl = `${frontendUrl}/exams/${req.params.id}/take?sebToken=${handoffToken}`;

    const policy = normalizeSebPolicy(req.exam.seb_policy) || { ...DEFAULT_SEB_POLICY };
    const proctoringRequired = isProctoringRequired(req.exam.proctoring_required);
    if (proctoringRequired) {
        const hasUrlRules = (policy.allowedUrls?.length || 0) + (policy.blockedUrls?.length || 0) > 0;
        if (hasUrlRules) {
            const minioPublic = process.env.MINIO_PUBLIC_ENDPOINT || 'http://localhost:9000';
            const minioRule = `${minioPublic.replace(/\/+$/, '')}/*`;
            if (!policy.allowedUrls.includes(minioRule)) {
                policy.allowedUrls.push(minioRule);
            }
        }
    }
    const browserExamKey = getBrowserExamKey(req.exam.id, policy);
    const xml = buildSebConfigXml({
        startUrl,
        policy,
        browserExamKey,
        allowUploads: proctoringRequired,
        allowMediaCapture: proctoringRequired
    });

    res.setHeader('Content-Type', 'application/seb');
    res.setHeader('Content-Disposition', `attachment; filename="exam_${req.params.id}.seb"`);
    res.send(xml);
});

// --- Instructor Exam Results ---

// GET /api/exams/:id/attempts (Instructor/Admin: List all attempts for exam)
router.get('/:id/attempts', requireAuth, checkExamAccess, async (req, res) => {
    // Only instructors and admins
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    try {
        const { studentId } = req.query;
        let query = `
            SELECT ea.*, u.name as student_name, u.email as student_email
            FROM exam_attempts ea
            JOIN users u ON ea.student_id = u.id
            WHERE ea.exam_id = $1
        `;
        const params = [req.params.id];

        if (studentId) {
            query += ` AND ea.student_id = $2`;
            params.push(studentId);
        }

        query += ` ORDER BY ea.submitted_at DESC NULLS LAST, ea.started_at DESC`;

        const result = await db.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('List Attempts Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/exams/:id/attempts/:attemptId (Instructor/Admin or owner student: Attempt detail with answers)
router.get('/:id/attempts/:attemptId', requireAuth, checkExamAccess, async (req, res) => {
    try {
        const { attemptId } = req.params;

        // Get Attempt
        const attRes = await db.query('SELECT * FROM exam_attempts WHERE id = $1 AND exam_id = $2', [attemptId, req.params.id]);
        if (attRes.rows.length === 0) return res.status(404).json({ error: 'Attempt not found' });
        const attempt = attRes.rows[0];

        // RBAC: Instructor/Admin can view any, Student only own
        if (req.user.role === 'student' && attempt.student_id !== req.user.id) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        // Get Answers with question details
        const ansRes = await db.query(`
            SELECT eaa.*, qb.prompt, qb.choices_json, qb.answer_json, qb.rubric, qb.type
            FROM exam_attempt_answers eaa
            LEFT JOIN question_bank_questions qb ON eaa.qbank_question_id = qb.id
            WHERE eaa.attempt_id = $1
            ORDER BY qb.created_at ASC
        `, [attemptId]);

        res.json({
            attempt,
            answers: ansRes.rows.map(a => ({
                questionId: a.qbank_question_id,
                prompt: a.prompt,
                type: a.type,
                rubric: a.rubric,
                choices: a.choices_json,
                selectedKey: a.selected_key,
                answerText: a.answer_text,
                answerData: a.answer_data, // Needed for file inputs and complex types
                feedback: a.feedback,
                correctKey: a.answer_json?.correctKey,
                isCorrect: a.is_correct,
                pointsAwarded: a.points_awarded
            }))
        });
    } catch (err) {
        console.error('Get Attempt Detail Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/exams/attempts/:id/grade
// Manual Grading Endpoint
router.post('/attempts/:id/grade', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const attemptId = req.params.id;
        const { grades } = req.body; // [{ questionId, score, feedback }]

        if (!grades || !Array.isArray(grades)) {
            return res.status(400).json({ error: 'Invalid payload: grades array required' });
        }

        // 1. Verify Attempt Exists
        const attRes = await db.query('SELECT * FROM exam_attempts WHERE id = $1', [attemptId]);
        if (attRes.rows.length === 0) return res.status(404).json({ error: 'Attempt not found' });
        const attempt = attRes.rows[0];

        // 2. Update Answers (Score & Feedback)
        for (const g of grades) {
            await db.query(
                `UPDATE exam_attempt_answers 
                 SET points_awarded = $1, feedback = $2, is_correct = (CASE WHEN $1 > 0 THEN TRUE ELSE FALSE END)
                 WHERE attempt_id = $3 AND qbank_question_id = $4`,
                [g.score, g.feedback || null, attemptId, g.questionId]
            );
        }

        // 3. Recalculate Total Score
        const sumRes = await db.query(
            'SELECT SUM(points_awarded) as total FROM exam_attempt_answers WHERE attempt_id = $1',
            [attemptId]
        );
        const newTotal = parseFloat(sumRes.rows[0].total || 0);

        // 4. Update Attempt Status
        await db.query(
            `UPDATE exam_attempts 
             SET score = $1, grading_status = 'graded' 
             WHERE id = $2`,
            [newTotal, attemptId]
        );

        // 5. Sync Gradebook
        const examRes = await db.query('SELECT course_id FROM exams WHERE id = $1', [attempt.exam_id]);
        if (examRes.rows.length > 0) {
            const courseId = examRes.rows[0].course_id;
            await db.query(`
                INSERT INTO grades (course_id, student_id, source_type, source_id, score, max_score, graded_by, updated_at)
                VALUES ($1, $2, 'exam', $3, $4, $5, $6, NOW())
                ON CONFLICT (course_id, student_id, source_type, source_id) WHERE source_id IS NOT NULL 
                DO UPDATE SET score = EXCLUDED.score, graded_by = EXCLUDED.graded_by, updated_at = NOW()
            `, [courseId, attempt.student_id, attempt.exam_id, newTotal, attempt.max_score, req.user.id]);
        }

        notifications.notifyExamGraded(attemptId);
        await logAuditEvent({
            actorUserId: req.user.id,
            actorRole: req.user.role,
            actionType: 'EXAM_GRADED',
            entityType: 'EXAM_ATTEMPT',
            entityId: attemptId,
            req,
            meta: { examId: attempt.exam_id }
        });

        res.json({ message: 'Grading saved', totalScore: newTotal });

    } catch (err) {
        console.error('Manual Grading Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
