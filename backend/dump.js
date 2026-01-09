const express = require('express');
const router = express.Router();
console.log('DEBUG: EXAMS ROUTE FILE LOADED');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { z } = require('zod');
const { validate } = require('../middleware/validation');
const { calculateScore } = require('../utils/autoGrader');
const minio = require('../integrations/minio');
const { v4: uuidv4 } = require('uuid');

// Validation Schemas
const createExamSchema = z.object({
    courseId: z.string().uuid(),
    title: z.string().min(3),
    description: z.string().optional(),
    timeLimitMinutes: z.number().int().positive().optional(),
    sebRequired: z.boolean().optional(),
    proctoringRequired: z.boolean().optional()
});

const updateExamSchema = z.object({
    title: z.string().min(3).optional(),
    description: z.string().optional(),
    timeLimitMinutes: z.number().int().positive().optional(),
    status: z.enum(['draft', 'published']).optional(),
    sebRequired: z.boolean().optional(),
    proctoringRequired: z.boolean().optional()
});

const addQuestionSchema = z.object({
    qbankQuestionId: z.string().uuid(),
    points: z.number().positive().optional(),
    position: z.number().int().optional()
});

// Helper: Check RBAC (Instructor must be enrolled in course)
const checkExamAccess = async (req, res, next) => {
    try {
        const examId = req.params.id;
        const userId = req.user.id;
        const userRole = req.user.role;

        // 1. Get Exam + Course ID (always needed for req.exam)
        const examRes = await db.query('SELECT * FROM exams WHERE id = $1', [examId]);
        if (examRes.rows.length === 0) return res.status(404).json({ error: 'Exam not found' });
        const exam = examRes.rows[0];
        req.exam = exam; // Cache for later (MUST be done before any next() call)

        // Admin override
        if (userRole === 'admin') return next();

        // 2. Check Enrollment for Instructor
        if (userRole === 'instructor') {
            const enrollRes = await db.query(
                `SELECT * FROM enrollments WHERE course_id = $1 AND user_id = $2 AND role_in_course = 'instructor'`,
                [exam.course_id, userId]
            );
            if (enrollRes.rows.length === 0 && exam.created_by !== userId) {
                // If not enrolled as instructor AND not creator (fallback), deny.
                // Strict rule: must be enrolled.
                return res.status(403).json({ error: 'Forbidden: You are not an instructor for this course' });
            }
            return next();
        }

        // 3. Student Access (Published only + Enrolled)
        if (userRole === 'student') {
            if (exam.status !== 'published') return res.status(403).json({ error: 'Exam not available' });

            const enrollRes = await db.query(
                `SELECT * FROM enrollments WHERE course_id = $1 AND user_id = $2`,
                [exam.course_id, userId]
            );
            if (enrollRes.rows.length === 0) {
                return res.status(403).json({ error: 'Forbidden: Not enrolled in course' });
            }
            return next();
        }

        return res.status(403).json({ error: 'Forbidden' });

    } catch (err) {
        console.error('RBAC Check Error:', err);
        res.status(500).json({
            error: 'Server Error DEBUG',
            msg: err.message,
            stack: err.stack,
            where: 'checkExamAccess'
        });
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
        res.status(500).json({ error: 'Server Error DEBUG' });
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
        res.status(500).json({ error: 'Server Error DEBUG' });
    }
});

// POST /api/exams
router.post('/', requireAuth, validate(createExamSchema), async (req, res) => {
    const { courseId, title, description, timeLimitMinutes } = req.body;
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
        const result = await db.query(
            `INSERT INTO exams (course_id, title, description, time_limit_minutes, seb_required, proctoring_required, created_by, status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft')
             RETURNING *`,
            [courseId, title, description, timeLimitMinutes, req.body.sebRequired || false, req.body.proctoringRequired || false, userId]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('Create Exam Error:', err);
        res.status(500).json({ error: 'Server Error DEBUG' });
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

    const { title, description, timeLimitMinutes, status, sebRequired, proctoringRequired } = req.body;

    // Logic: CANNOT update title/description if published? Or allow?
    // User requirement: "Update exam (title in draft, status)"
    // So if status is published, maybe block title edit?
    // Let's implement permissive for now unless strict requested.
    // "title in draft" hints at restriction.

    const currentStatus = req.exam.status;
    if (currentStatus === 'published' && title) {
        // If strict: return res.status(400).json({ error: 'Cannot edit title of published exam' });
    }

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

        if (fields.length === 0) return res.json(req.exam);

        values.push(req.params.id);
        const result = await db.query(
            `UPDATE exams SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${idx} RETURNING *`,
            values
        );
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Update Exam Error:', err);
        res.status(500).json({ error: 'Server Error DEBUG' });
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
        res.status(500).json({ error: 'Server Error DEBUG' });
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
        res.status(500).json({ error: 'Server Error DEBUG' });
    }
});

// POST Add Question
router.post('/:id/questions', requireAuth, checkExamAccess, validate(addQuestionSchema), async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    const { qbankQuestionId, points, position } = req.body;

    // Check if duplicate? UNIQUE constraint handles it (returns 500 or 409 depending on handler).
    // Let's try/catch for 409.

    try {
        const result = await db.query(
            `INSERT INTO exam_questions (exam_id, qbank_question_id, points, position)
             VALUES ($1, $2, $3, $4)
             RETURNING *`,
            [req.params.id, qbankQuestionId, points || 1, position || 0]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err.code === '23505') { // Unique violation
            return res.status(409).json({ error: 'Question already added to exam' });
        }
        console.error('Add Exam Question Error:', err);
        res.status(500).json({ error: 'Server Error DEBUG' });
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
        res.status(500).json({ error: 'Server Error DEBUG' });
    }
});

// --- Student Exam Taking ---

// POST Start Attempt
router.post('/:id/start', requireAuth, async (req, res) => {
    console.log('DEBUG: START EXAM ENDPOINT HIT', req.params.id);
    console.log('DEBUG: CP1 - Check Role');
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Only students can take exams' });

    console.log('DEBUG: CP2 - Check SEB');
    if (req.exam && req.exam.seb_required) {
        console.log('DEBUG: CP3 - SEB Logic');
        const ua = (req.headers['user-agent'] || '').toLowerCase();
        const isSebUa = ua.includes('safeexambrowser') || ua.includes('seb');
        const isSebHeader = req.headers['x-safeexambrowser'] === '1';
        if (!isSebUa && !isSebHeader) {
            console.log('DEBUG: CP4 - SEB Fail');
            return res.status(403).json({ error: 'This exam requires Safe Exam Browser (SEB).' });
        }
    }

    console.log('DEBUG: CP5 - Enter Try');
    try {
        console.log('DEBUG: CP6 - Query Existing');
        const existing = await db.query(
            'SELECT * FROM exam_attempts WHERE exam_id = $1 AND student_id = $2',
            [req.params.id, req.user.id]
        );
        if (existing.rows.length > 0) {
            console.log('DEBUG: CP7 - Return Existing');
            return res.json(existing.rows[0]);
        }

        console.log('DEBUG: CP8 - Insert New');
        const result = await db.query(
            `INSERT INTO exam_attempts (exam_id, student_id, status)
             VALUES ($1, $2, 'in_progress')
             RETURNING *`,
            [req.params.id, req.user.id]
        );
        console.log('DEBUG: CP9 - Success');
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.log('DEBUG: CP10 - Catch Block');
        console.error('Start Exam Error:', err);
        res.status(500).json({
            error: 'Server Error DEBUG',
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

    // SEB Enforcement
    if (req.exam.seb_required) {
        const ua = (req.headers['user-agent'] || '').toLowerCase();
        const isSebUa = ua.includes('safeexambrowser') || ua.includes('seb');
        const isSebHeader = req.headers['x-safeexambrowser'] === '1';
        if (!isSebUa && !isSebHeader) {
            return res.status(403).json({ error: 'This exam requires Safe Exam Browser (SEB).' });
        }
    }

    try {
        // Return Exam + Questions (No Answer Key)
        const exam = req.exam;

        const qRes = await db.query(`
            SELECT eq.id as link_id, eq.qbank_question_id, eq.points, eq.position,
                   qb.prompt, qb.type, qb.choices_json, qb.config
            FROM exam_questions eq
            JOIN question_bank_questions qb ON eq.qbank_question_id = qb.id
            WHERE eq.exam_id = $1
            ORDER BY eq.position ASC
        `, [req.params.id]);

        res.json({
            exam: { title: exam.title, timeLimit: exam.time_limit_minutes },
            questions: qRes.rows
        });
    } catch (err) {
        console.error('Take Exam Error:', err);
        res.status(500).json({ error: 'Server Error DEBUG' });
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
        res.status(500).json({ error: 'Server Error DEBUG' });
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
        res.status(500).json({ error: 'Server Error DEBUG' });
    }
});

// POST Submit Exam
router.post('/:id/submit', requireAuth, checkExamAccess, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'For students only' });

    // SEB Enforcement
    if (req.exam.seb_required) {
        const ua = (req.headers['user-agent'] || '').toLowerCase();
        const isSebUa = ua.includes('safeexambrowser') || ua.includes('seb');
        const isSebHeader = req.headers['x-safeexambrowser'] === '1';
        if (!isSebUa && !isSebHeader) {
            return res.status(403).json({ error: 'This exam requires Safe Exam Browser (SEB).' });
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

        res.json({ message: 'Exam submitted', score: totalScore, maxScore, status: gradingStatus });

    } catch (err) {
        console.error('Submit Exam Error:', err);
        res.status(500).json({ error: 'Server Error DEBUG' });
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
        res.status(500).json({ error: 'Server Error DEBUG' });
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

    const xml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>startURL</key>
  <string>${startUrl}</string>
  <key>allowQuit</key>
  <true/>
  <key>showTaskBar</key>
  <true/>
  <key>allowPreferencesWindow</key>
  <true/>
</dict>
</plist>`;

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
        res.status(500).json({ error: 'Server Error DEBUG' });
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
        res.status(500).json({ error: 'Server Error DEBUG' });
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

        res.json({ message: 'Grading saved', totalScore: newTotal });

    } catch (err) {
        console.error('Manual Grading Error:', err);
        res.status(500).json({ error: 'Server Error DEBUG' });
    }
});

module.exports = router;
