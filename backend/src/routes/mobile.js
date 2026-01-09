// Mobile M1 Endpoints for Exam Flow
// This module extends the exams router with mobile-specific endpoints

const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const minio = require('../integrations/minio');
const { v4: uuidv4 } = require('uuid');

// Helper functions (imported pattern from exams.js)
const normalizeProctoringData = (value) => {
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
    if (!value) return { ...DEFAULT_PROCTORING_DATA };
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return {
        ...DEFAULT_PROCTORING_DATA,
        ...parsed,
        events: Array.isArray(parsed.events) ? parsed.events : [],
        videoParts: Array.isArray(parsed.videoParts) ? parsed.videoParts : [],
        summary: { ...DEFAULT_PROCTORING_SUMMARY, ...(parsed.summary || {}) }
    };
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
    return result.rows[0] || null;
};

const isSebRequired = (value) => value === true || value === 'true' || value === 1;
const isProctoringRequired = (value) => value === true || value === 'true' || value === 1;

// Auto grading (simplified - in reality should import from exams.js or shared module)
const calculateScore = (question, rawAnswer) => {
    if (rawAnswer === undefined || rawAnswer === null) {
        return { isCorrect: false, score: 0 };
    }
    const type = question.type;
    let answerJson = question.answer_json;
    if (typeof answerJson === 'string') {
        try { answerJson = JSON.parse(answerJson); } catch { answerJson = {}; }
    }

    if (type === 'mcq' || type === 'mcq_single' || type === 'true_false') {
        const correctKey = answerJson?.correctKey || answerJson?.correct;
        const isCorrect = String(rawAnswer).toLowerCase() === String(correctKey).toLowerCase();
        return { isCorrect, score: isCorrect ? 1 : 0 };
    }
    if (type === 'mcq_multi') {
        const correctKeys = answerJson?.correctKeys || [];
        const selected = Array.isArray(rawAnswer) ? rawAnswer : [];
        if (correctKeys.length === 0) return { isCorrect: false, score: 0 };
        const intersection = selected.filter(k => correctKeys.includes(k));
        const score = intersection.length / correctKeys.length;
        return { isCorrect: score === 1, score };
    }
    if (type === 'short_answer') {
        const acceptable = answerJson?.acceptable || [answerJson?.correct].filter(Boolean);
        const answer = String(rawAnswer).trim().toLowerCase();
        const isCorrect = acceptable.some(a => String(a).trim().toLowerCase() === answer);
        return { isCorrect, score: isCorrect ? 1 : 0 };
    }
    // Manual grading types
    return { isCorrect: false, score: 0 };
};

// Notification stub
const notifications = {
    notifyExamGraded: (attemptId) => {
        console.log(`[Notification] Exam graded: ${attemptId}`);
    }
};

// ==============================================================================
// MOBILE M1 ENDPOINTS
// ==============================================================================

// GET /api/mobile/exams/attempts (Student: Get attempts summary)
router.get('/exams/attempts', requireAuth, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });

    try {
        const { courseId } = req.query;
        if (!courseId) return res.status(400).json({ error: 'courseId required' });

        const enrollCheck = await db.query('SELECT 1 FROM enrollments WHERE course_id = $1 AND user_id = $2', [courseId, req.user.id]);
        if (enrollCheck.rows.length === 0) return res.json([]);

        const result = await db.query(`
            SELECT 
                ea.id as attempt_id,
                ea.exam_id,
                ea.status,
                ea.grading_status,
                ea.started_at,
                ea.submitted_at,
                ea.score,
                ea.max_score
            FROM exam_attempts ea
            JOIN exams e ON ea.exam_id = e.id
            WHERE e.course_id = $1 AND ea.student_id = $2
            ORDER BY ea.started_at DESC
        `, [courseId, req.user.id]);

        res.json(result.rows);
    } catch (err) {
        console.error('Attempts Summary Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/mobile/exams/attempts/:attemptId/take (Resume exam with drafts)
router.get('/exams/attempts/:attemptId/take', requireAuth, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });

    try {
        const { attemptId } = req.params;

        const attempt = await loadAttemptWithExam(attemptId);
        if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
        if (attempt.student_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
        if (attempt.status === 'submitted') return res.status(400).json({ error: 'Attempt already submitted' });

        const examRes = await db.query('SELECT * FROM exams WHERE id = $1', [attempt.exam_id]);
        const exam = examRes.rows[0];
        if (!exam) return res.status(404).json({ error: 'Exam not found' });

        const qRes = await db.query(`
            SELECT eq.id as link_id, eq.qbank_question_id, eq.points, eq.position,
                   qb.prompt, qb.type, qb.choices_json, qb.config
            FROM exam_questions eq
            JOIN question_bank_questions qb ON eq.qbank_question_id = qb.id
            WHERE eq.exam_id = $1
            ORDER BY eq.position ASC
        `, [attempt.exam_id]);

        // Try to get drafts (table may not exist yet)
        let draftAnswers = {};
        try {
            const draftRes = await db.query(
                'SELECT question_id, value FROM exam_answer_drafts WHERE attempt_id = $1',
                [attemptId]
            );
            for (const d of draftRes.rows) {
                draftAnswers[d.question_id] = d.value;
            }
        } catch (draftErr) {
            console.warn('Drafts table not ready:', draftErr.message);
        }

        const proctoring = normalizeProctoringData(attempt.proctoring);
        const timeLimitSeconds = (exam.time_limit_minutes || 60) * 60;

        res.json({
            attempt: { id: attempt.id, startedAt: attempt.started_at, status: attempt.status },
            exam: {
                id: exam.id,
                title: exam.title,
                timeLimitSeconds,
                proctoringRequired: isProctoringRequired(exam.proctoring_required),
                sebRequired: isSebRequired(exam.seb_required)
            },
            questions: qRes.rows,
            draftAnswers,
            proctoring: { idPhotoUploaded: Boolean(proctoring.idPhotoKey), required: isProctoringRequired(exam.proctoring_required) },
            serverNowEpochMs: Date.now()
        });
    } catch (err) {
        console.error('Take By Attempt Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// PATCH /api/mobile/exams/attempts/:attemptId/answers (Autosave)
router.patch('/exams/attempts/:attemptId/answers', requireAuth, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });

    try {
        const { attemptId } = req.params;
        const { answers } = req.body;

        if (!answers || !Array.isArray(answers)) return res.status(400).json({ error: 'answers array required' });
        if (answers.length > 500) return res.status(400).json({ error: 'Too many answers (max 500)' });

        const attempt = await loadAttemptWithExam(attemptId);
        if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
        if (attempt.student_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
        if (attempt.status === 'submitted') return res.status(400).json({ error: 'Attempt already submitted' });

        let savedCount = 0;
        for (const ans of answers) {
            if (!ans.questionId) continue;
            await db.query(`
                INSERT INTO exam_answer_drafts (attempt_id, question_id, user_id, value, updated_at)
                VALUES ($1, $2, $3, $4, NOW())
                ON CONFLICT (attempt_id, question_id)
                DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()
            `, [attemptId, ans.questionId, req.user.id, JSON.stringify(ans.value)]);
            savedCount++;
        }

        res.json({ ok: true, savedCount, serverNowEpochMs: Date.now() });
    } catch (err) {
        console.error('Autosave Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/mobile/exams/attempts/:attemptId/submit
router.post('/exams/attempts/:attemptId/submit', requireAuth, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });

    try {
        const { attemptId } = req.params;
        const { finalAnswers } = req.body;

        const attempt = await loadAttemptWithExam(attemptId);
        if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
        if (attempt.student_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });

        // Idempotent
        if (attempt.status === 'submitted') {
            return res.json({ status: 'submitted', score: attempt.score, maxScore: attempt.max_score, gradingStatus: attempt.grading_status, message: 'Already submitted' });
        }

        // Get drafts
        let answers = {};
        try {
            const draftRes = await db.query('SELECT question_id, value FROM exam_answer_drafts WHERE attempt_id = $1', [attemptId]);
            for (const d of draftRes.rows) {
                try { answers[d.question_id] = typeof d.value === 'string' ? JSON.parse(d.value) : d.value; } catch { answers[d.question_id] = d.value; }
            }
        } catch { /* drafts table may not exist */ }

        if (finalAnswers && typeof finalAnswers === 'object') Object.assign(answers, finalAnswers);

        const examRes = await db.query('SELECT * FROM exams WHERE id = $1', [attempt.exam_id]);
        const exam = examRes.rows[0];

        const qRes = await db.query(`
            SELECT eq.qbank_question_id, eq.points, qb.answer_json, qb.type, qb.config
            FROM exam_questions eq
            JOIN question_bank_questions qb ON eq.qbank_question_id = qb.id
            WHERE eq.exam_id = $1
        `, [attempt.exam_id]);

        let totalScore = 0, maxScore = 0, hasPending = false;
        const answerInserts = [];

        for (const q of qRes.rows) {
            const qId = q.qbank_question_id;
            const points = parseFloat(q.points);
            maxScore += points;
            const rawAnswer = answers[qId];
            const result = calculateScore(q, rawAnswer);
            if (['long_answer', 'text', 'file_upload', 'code'].includes(q.type)) { hasPending = true; result.isCorrect = false; result.score = 0; }
            const pointsAwarded = result.score * points;
            totalScore += pointsAwarded;

            let selectedKey = null, answerText = null, answerData = null;
            if (['mcq', 'mcq_single', 'true_false'].includes(q.type)) {
                selectedKey = rawAnswer != null ? (typeof rawAnswer === 'string' ? rawAnswer : JSON.stringify(rawAnswer)) : null;
            } else if (q.type === 'mcq_multi') {
                answerData = rawAnswer != null ? JSON.stringify(rawAnswer) : null;
            } else if (['short_answer', 'long_answer', 'text', 'code'].includes(q.type)) {
                answerText = rawAnswer != null ? (typeof rawAnswer === 'string' ? rawAnswer : JSON.stringify(rawAnswer)) : null;
            } else {
                // For other types, store as JSON if object, otherwise as null
                answerData = rawAnswer != null ? (typeof rawAnswer === 'object' ? JSON.stringify(rawAnswer) : JSON.stringify(String(rawAnswer))) : null;
            }

            answerInserts.push({ qbank_question_id: qId, selected_key: selectedKey, answer_text: answerText, answer_data: answerData, is_correct: result.isCorrect, points_awarded: pointsAwarded });
        }

        const gradingStatus = hasPending ? 'pending' : 'graded';
        await db.query('UPDATE exam_attempts SET status = $1, grading_status = $2, submitted_at = NOW(), score = $3, max_score = $4 WHERE id = $5', ['submitted', gradingStatus, totalScore, maxScore, attemptId]);

        for (const ans of answerInserts) {
            await db.query(`INSERT INTO exam_attempt_answers (attempt_id, qbank_question_id, selected_key, answer_text, answer_data, is_correct, points_awarded) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [attemptId, ans.qbank_question_id, ans.selected_key, ans.answer_text, ans.answer_data, ans.is_correct, ans.points_awarded]);
        }

        await db.query(`INSERT INTO grades (course_id, student_id, source_type, source_id, score, max_score, graded_by) VALUES ($1, $2, 'exam', $3, $4, $5, NULL)
            ON CONFLICT (course_id, student_id, source_type, source_id) WHERE source_id IS NOT NULL DO UPDATE SET score = EXCLUDED.score, max_score = EXCLUDED.max_score, updated_at = NOW()`,
            [exam.course_id, req.user.id, attempt.exam_id, totalScore, maxScore]);

        if (isProctoringRequired(exam.proctoring_required)) {
            await updateAttemptProctoring(attemptId, (c) => ({ ...c, videoStatus: 'STOPPED', summary: { ...c.summary, completedAt: new Date().toISOString() } }));
        }

        try { await db.query('DELETE FROM exam_answer_drafts WHERE attempt_id = $1', [attemptId]); } catch { /* ignore */ }
        if (gradingStatus === 'graded') notifications.notifyExamGraded(attemptId);

        res.json({ status: 'submitted', score: totalScore, maxScore, gradingStatus, message: 'Exam submitted' });
    } catch (err) {
        console.error('Submit By Attempt Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/mobile/exams/attempts/:attemptId/result
router.get('/exams/attempts/:attemptId/result', requireAuth, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });
    try {
        const attRes = await db.query('SELECT * FROM exam_attempts WHERE id = $1', [req.params.attemptId]);
        if (attRes.rows.length === 0) return res.status(404).json({ error: 'Attempt not found' });
        const attempt = attRes.rows[0];
        if (attempt.student_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
        res.json({ attemptId: attempt.id, examId: attempt.exam_id, status: attempt.status, gradingStatus: attempt.grading_status, score: attempt.score, maxScore: attempt.max_score, startedAt: attempt.started_at, submittedAt: attempt.submitted_at });
    } catch (err) {
        console.error('Result By Attempt Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/mobile/exams/attempts/:attemptId/proctoring/events (Batch)
const MAX_PROCTORING_EVENTS = 200;
const ALLOWED_EVENT_TYPES = new Set(['FOCUS_LOST', 'VISIBILITY_HIDDEN', 'FULLSCREEN_EXIT', 'COPY_ATTEMPT', 'PASTE_ATTEMPT', 'APP_BACKGROUND', 'APP_FOREGROUND', 'NETWORK_OFFLINE', 'NETWORK_ONLINE', 'ORIENTATION_CHANGE', 'PERMISSION_DENIED']);

router.post('/exams/attempts/:attemptId/proctoring/events', requireAuth, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });
    try {
        const { attemptId } = req.params;
        const { events } = req.body;
        if (!events || !Array.isArray(events)) return res.status(400).json({ error: 'events array required' });
        if (events.length > MAX_PROCTORING_EVENTS) return res.status(400).json({ error: `Too many events (max ${MAX_PROCTORING_EVENTS})` });

        const attempt = await loadAttemptWithExam(attemptId);
        if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
        if (attempt.student_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
        if (!isProctoringRequired(attempt.proctoring_required)) return res.status(400).json({ error: 'Proctoring not required' });

        const validEvents = events.filter(e => e.type && ALLOWED_EVENT_TYPES.has(e.type));
        await updateAttemptProctoring(attemptId, (current) => {
            const nextEvents = [...(current.events || [])];
            const summary = { ...current.summary };
            for (const e of validEvents) {
                nextEvents.push({ type: e.type, at: e.tsClient || new Date().toISOString(), meta: e.payload || {} });
                if (e.type === 'FOCUS_LOST' || e.type === 'APP_BACKGROUND') summary.focusLossCount += 1;
                if (e.type === 'VISIBILITY_HIDDEN') summary.visibilityHiddenCount += 1;
            }
            return { ...current, events: nextEvents, summary };
        });
        res.json({ ok: true, acceptedCount: validEvents.length });
    } catch (err) {
        console.error('Batch Proctoring Events Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/mobile/exams/attempts/:attemptId/proctoring/id-photo/presign
router.post('/exams/attempts/:attemptId/proctoring/id-photo/presign', requireAuth, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });
    try {
        const { attemptId } = req.params;
        const attempt = await loadAttemptWithExam(attemptId);
        if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
        if (attempt.student_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
        if (!isProctoringRequired(attempt.proctoring_required)) return res.status(400).json({ error: 'Proctoring not required' });

        const objectKey = `proctoring/${attemptId}/id_photo/${uuidv4()}.jpg`;
        const uploadUrl = await minio.getPresignedUploadUrl(objectKey, 'image/jpeg');

        await updateAttemptProctoring(attemptId, (c) => ({
            ...c,
            idPhotoKey: objectKey,
            idPhotoUploadedAt: new Date().toISOString(),
            idPhotoStatus: 'RECEIVED'
        }));

        res.json({ uploadUrl, key: objectKey });
    } catch (err) {
        console.error('ID Photo Presign Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/mobile/exams/attempts/:attemptId/proctoring/id-photo/complete
router.post('/exams/attempts/:attemptId/proctoring/id-photo/complete', requireAuth, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });
    try {
        const { attemptId } = req.params;
        const { objectKey } = req.body;
        const attempt = await loadAttemptWithExam(attemptId);
        if (!attempt) return res.status(404).json({ error: 'Attempt not found' });
        if (attempt.student_id !== req.user.id) return res.status(403).json({ error: 'Forbidden' });
        await updateAttemptProctoring(attemptId, (c) => ({ ...c, idPhotoKey: objectKey || c.idPhotoKey, idPhotoUploadedAt: new Date().toISOString(), idPhotoStatus: 'VERIFIED' }));
        res.json({ ok: true });
    } catch (err) {
        console.error('ID Photo Complete Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
