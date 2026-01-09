const express = require('express');
const router = express.Router();
const { z } = require('zod');
const pool = require('../db');
const { requireAuth } = require('../middleware/auth');
const minio = require('../integrations/minio');
const notifications = require('../services/notificationService');
const { v4: uuidv4 } = require('uuid');

// Schemas
const createAssignmentSchema = z.object({
    title: z.string().min(1),
    description: z.string().optional(),
    dueAt: z.string().optional(),
});

const gradeSchema = z.object({
    grade: z.number(),
    feedback: z.string().optional()
});

// Helper: Get course by code
const getCourseByCode = async (code) => {
    const res = await pool.query('SELECT * FROM courses WHERE code = $1', [code.toUpperCase()]);
    return res.rows[0];
};

const getCourseById = async (id) => {
    const res = await pool.query('SELECT * FROM courses WHERE id = $1', [id]);
    return res.rows[0];
};

// Helper: Mattermost notification
const notifyMattermost = async (message) => {
    try {
        const { MATTERMOST_BASE_URL, MATTERMOST_TOKEN, MATTERMOST_CHANNEL_ID } = process.env;
        if (MATTERMOST_BASE_URL && MATTERMOST_TOKEN && MATTERMOST_CHANNEL_ID) {
            const mm = require('../integrations/mattermost');
            await mm.postMessage(MATTERMOST_BASE_URL, MATTERMOST_TOKEN, MATTERMOST_CHANNEL_ID, message);
        }
    } catch (e) {
        console.error('MM Notify Error:', e.message);
    }
};

// ============================================
// ROOT ROUTES (MUST BE FIRST - before :code patterns)
// ============================================

// GET /api/assignments?courseId=xxx
router.get('/', requireAuth, async (req, res) => {
    try {
        const courseId = req.query.courseId;
        if (!courseId) return res.status(400).json({ error: 'courseId query param required' });

        // RBAC: Check enrollment (unless admin)
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT * FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, courseId]
            );
            if (enroll.rows.length === 0) {
                return res.status(403).json({ error: 'Not enrolled in this course' });
            }
        }

        const assignments = await pool.query(
            'SELECT * FROM assignments WHERE course_id = $1 ORDER BY due_at ASC',
            [courseId]
        );
        res.json(assignments.rows);
    } catch (err) {
        console.error('[Assignments List Root Error]', err);
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// POST /api/assignments (body: { courseId, title, description, dueAt })
router.post('/', requireAuth, async (req, res) => {
    try {
        console.log('[Assignments Create Root] payload:', req.body);
        const { courseId, title, description, dueAt } = req.body;

        if (!courseId) return res.status(400).json({ error: 'courseId required in body' });
        if (!title) return res.status(400).json({ error: 'title required' });

        // Get course
        const course = await getCourseById(courseId);
        if (!course) return res.status(404).json({ error: 'Course not found' });

        // RBAC: admin or enrolled instructor
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, course.id]
            );
            if (enroll.rows.length === 0 || enroll.rows[0].role_in_course !== 'instructor') {
                return res.status(403).json({ error: 'Must be instructor to create assignments' });
            }
        }

        // Handle Date parsing
        let dueAtDate = null;
        if (dueAt) {
            dueAtDate = new Date(dueAt).toISOString();
        }

        const id = uuidv4();
        const newAss = await pool.query(
            `INSERT INTO assignments (id, course_id, title, description, due_at, created_by)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [id, course.id, title, description || null, dueAtDate, req.user.id]
        );

        notifications.notifyAssignmentAssigned(newAss.rows[0].id);

        res.status(201).json(newAss.rows[0]);
    } catch (err) {
        console.error('[Assignments Create Root Error]', err);
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// ============================================
// PARAMETERIZED ROUTES (with :code)
// ============================================

// GET /api/assignments/course/:code
router.get('/course/:code', requireAuth, async (req, res) => {
    try {
        const { code } = req.params;
        const course = await getCourseByCode(code);
        if (!course) return res.status(404).json({ error: 'Course not found' });

        if (req.user.role !== 'admin') {
            const enroll = await pool.query('SELECT * FROM enrollments WHERE user_id = $1 AND course_id = $2', [req.user.id, course.id]);
            if (enroll.rows.length === 0) return res.status(403).json({ error: 'Not enrolled' });
        }

        const assignments = await pool.query('SELECT * FROM assignments WHERE course_id = $1 ORDER BY due_at ASC', [course.id]);
        res.json(assignments.rows);
    } catch (err) {
        console.error('[Assignments List Error]', err);
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// POST /api/assignments/course/:code
router.post('/course/:code', requireAuth, async (req, res) => {
    try {
        const { code } = req.params;
        const { title, description, dueAt } = createAssignmentSchema.parse(req.body);
        const course = await getCourseByCode(code);
        if (!course) return res.status(404).json({ error: 'Course not found' });

        if (req.user.role !== 'admin') {
            const enroll = await pool.query('SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2', [req.user.id, course.id]);
            if (enroll.rows.length === 0 || enroll.rows[0].role_in_course !== 'instructor') {
                return res.status(403).json({ error: 'Forbidden' });
            }
        }

        let dueAtDate = dueAt ? new Date(dueAt).toISOString() : null;

        const id = uuidv4();
        const newAss = await pool.query(
            `INSERT INTO assignments (id, course_id, title, description, due_at, created_by)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
            [id, course.id, title, description || null, dueAtDate, req.user.id]
        );

        notifications.notifyAssignmentAssigned(newAss.rows[0].id);

        res.status(201).json(newAss.rows[0]);
    } catch (err) {
        console.error('[Assignments Create Error]', err);
        if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors });
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// ============================================
// SUBMISSIONS
// ============================================

// POST /api/assignments/:id/submit/start (Get presigned URL)
router.post('/:id/submit/start', requireAuth, async (req, res) => {
    try {
        const { id: assignmentId } = req.params;
        const assignment = await pool.query('SELECT * FROM assignments WHERE id = $1', [assignmentId]);
        if (assignment.rows.length === 0) return res.status(404).json({ error: 'Assignment not found' });
        const assData = assignment.rows[0];

        if (req.user.role !== 'admin') {
            const enroll = await pool.query('SELECT * FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, assData.course_id]);
            if (enroll.rows.length === 0) return res.status(403).json({ error: 'Not enrolled' });
        }

        const course = await getCourseById(assData.course_id);
        const courseCode = course ? course.code : 'UNKNOWN';

        const fileName = req.body.fileName || 'submission';
        const safeName = fileName.replace(/[^a-zA-Z0-9.-]/g, '_');
        const key = `course/${courseCode}/assignments/${assignmentId}/submissions/${req.user.id}/${Date.now()}-${safeName}`;

        const uploadUrl = await minio.getPresignedUploadUrl(key, req.body.fileType || 'application/octet-stream');

        res.json({ uploadUrl, key });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/assignments/:id/submit/finish (Confirm upload)
router.post('/:id/submit/finish', requireAuth, async (req, res) => {
    try {
        const { id: assignmentId } = req.params;
        const { key } = req.body;

        if (!key) return res.status(400).json({ error: 'key required' });

        const assignment = await pool.query('SELECT * FROM assignments WHERE id = $1', [assignmentId]);
        if (assignment.rows.length === 0) return res.status(404).json({ error: 'Assignment not found' });

        const subId = uuidv4();
        const existing = await pool.query(
            'SELECT id FROM submissions WHERE assignment_id = $1 AND student_user_id = $2',
            [assignmentId, req.user.id]
        );

        let result;
        if (existing.rows.length > 0) {
            result = await pool.query(
                `UPDATE submissions SET file_key = $1, submitted_at = NOW() 
                 WHERE assignment_id = $2 AND student_user_id = $3 RETURNING *`,
                [key, assignmentId, req.user.id]
            );
        } else {
            result = await pool.query(
                `INSERT INTO submissions (id, assignment_id, student_user_id, file_key)
                 VALUES ($1, $2, $3, $4) RETURNING *`,
                [subId, assignmentId, req.user.id, key]
            );
        }

        const course = await getCourseById(assignment.rows[0].course_id);
        await notifyMattermost(`📩 **New Submission**\n**Course:** ${course?.code}\n**Student:** ${req.user.email}`);

        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/assignments/:id/submissions (List)
router.get('/:id/submissions', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const assignment = await pool.query('SELECT * FROM assignments WHERE id = $1', [id]);
        if (assignment.rows.length === 0) return res.status(404).json({ error: 'Not found' });
        const assData = assignment.rows[0];

        let submissions;
        if (req.user.role === 'admin') {
            const r = await pool.query(`
                SELECT s.*, u.name as student_name, u.email as student_email 
                FROM submissions s
                JOIN users u ON s.student_user_id = u.id
                WHERE s.assignment_id = $1 ORDER BY s.submitted_at DESC`, [id]);
            submissions = r.rows;
        } else {
            const enroll = await pool.query('SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2', [req.user.id, assData.course_id]);
            const role = enroll.rows[0]?.role_in_course;

            if (role === 'instructor') {
                const r = await pool.query(`
                    SELECT s.*, u.name as student_name, u.email as student_email 
                    FROM submissions s
                    JOIN users u ON s.student_user_id = u.id
                    WHERE s.assignment_id = $1 ORDER BY s.submitted_at DESC`, [id]);
                submissions = r.rows;
            } else {
                const r = await pool.query(`
                    SELECT s.* 
                    FROM submissions s
                    WHERE s.assignment_id = $1 AND s.student_user_id = $2`, [id, req.user.id]);
                submissions = r.rows;
            }
        }
        res.json(submissions);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/assignments/submissions/:id/download-url
router.get('/submissions/:id/download-url', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const r = await pool.query('SELECT * FROM submissions WHERE id = $1', [id]);
        if (r.rows.length === 0) return res.status(404).json({ error: 'Not found' });
        const sub = r.rows[0];

        if (!sub.file_key) return res.status(404).json({ error: 'No file' });

        const url = await minio.getPresignedDownloadUrl(sub.file_key);
        res.json({ downloadUrl: url });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/assignments/submissions/:id/grade
router.post('/submissions/:id/grade', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const gradeData = z.object({
            grade: z.number(),
            maxScore: z.number().optional(),
            feedback: z.string().optional()
        }).parse(req.body);

        const r = await pool.query('SELECT * FROM submissions WHERE id = $1', [id]);
        if (r.rows.length === 0) return res.status(404).json({ error: 'Submission not found' });
        const sub = r.rows[0];

        const ass = await pool.query('SELECT * FROM assignments WHERE id = $1', [sub.assignment_id]);
        if (ass.rows.length === 0) return res.status(404).json({ error: 'Assignment not found' });
        const assignment = ass.rows[0];

        if (req.user.role !== 'admin') {
            const en = await pool.query(
                'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, assignment.course_id]
            );
            if (en.rows.length === 0 || en.rows[0].role_in_course !== 'instructor') {
                return res.status(403).json({ error: 'Forbidden' });
            }
        }

        const updated = await pool.query(
            `UPDATE submissions SET grade = $1, feedback = $2, graded_at = NOW(), graded_by = $3 
             WHERE id = $4 RETURNING *`,
            [gradeData.grade, gradeData.feedback || null, req.user.id, id]
        );

        const maxScore = gradeData.maxScore || 100;
        await pool.query(`
            INSERT INTO grades (course_id, student_id, source_type, source_id, score, max_score, feedback, graded_by)
            VALUES ($1, $2, 'assignment', $3, $4, $5, $6, $7)
            ON CONFLICT (course_id, student_id, source_type, source_id) WHERE source_id IS NOT NULL
            DO UPDATE SET score = EXCLUDED.score, max_score = EXCLUDED.max_score, 
                          feedback = EXCLUDED.feedback, graded_by = EXCLUDED.graded_by, updated_at = NOW()
        `, [assignment.course_id, sub.student_user_id, sub.assignment_id, gradeData.grade, maxScore, gradeData.feedback || null, req.user.id]);

        const student = await pool.query('SELECT email FROM users WHERE id = $1', [sub.student_user_id]);
        await notifyMattermost(`✅ **Graded:** ${assignment.title} for ${student.rows[0]?.email} — **Grade:** ${gradeData.grade}/${maxScore}`);

        notifications.notifyAssignmentGraded(id);

        res.json(updated.rows[0]);
    } catch (err) {
        if (err instanceof z.ZodError) return res.status(400).json({ error: err.errors });
        console.error('[Grade Submission Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
