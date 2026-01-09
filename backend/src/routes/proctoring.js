const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const minio = require('../integrations/minio');
const { v4: uuidv4 } = require('uuid');

// Rate limit for heartbeats (in-memory, demo only)
const heartbeatLimits = new Map();

// ==================== STUDENT ENDPOINTS ====================

// POST /api/proctoring/exams/:examId/start - Start proctoring session
router.post('/exams/:examId/start', requireAuth, async (req, res) => {
    if (req.user.role !== 'student') return res.status(403).json({ error: 'Students only' });

    try {
        const { examId } = req.params;

        // Get exam
        const examRes = await db.query('SELECT * FROM exams WHERE id = $1', [examId]);
        if (examRes.rows.length === 0) return res.status(404).json({ error: 'Exam not found' });
        const exam = examRes.rows[0];

        // Check enrollment
        const enrollRes = await db.query(
            'SELECT * FROM enrollments WHERE course_id = $1 AND user_id = $2',
            [exam.course_id, req.user.id]
        );
        if (enrollRes.rows.length === 0) return res.status(403).json({ error: 'Not enrolled' });

        // Get active attempt
        const attemptRes = await db.query(
            "SELECT * FROM exam_attempts WHERE exam_id = $1 AND student_id = $2 AND status = 'in_progress'",
            [examId, req.user.id]
        );
        if (attemptRes.rows.length === 0) return res.status(400).json({ error: 'No active attempt. Start exam first.' });
        const attempt = attemptRes.rows[0];

        // Check if session already exists
        const existingRes = await db.query(
            'SELECT * FROM proctoring_sessions WHERE attempt_id = $1',
            [attempt.id]
        );
        if (existingRes.rows.length > 0) {
            return res.json(existingRes.rows[0]); // Return existing session
        }

        // Create new session
        const result = await db.query(`
            INSERT INTO proctoring_sessions (attempt_id, exam_id, course_id, student_id)
            VALUES ($1, $2, $3, $4)
            RETURNING *
        `, [attempt.id, examId, exam.course_id, req.user.id]);

        console.log(`[Proctoring] Session started for attempt ${attempt.id}`);
        res.status(201).json(result.rows[0]);

    } catch (err) {
        console.error('[Proctoring Start Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/proctoring/:sessionId/heartbeat
router.post('/:sessionId/heartbeat', requireAuth, async (req, res) => {
    try {
        const { sessionId } = req.params;

        // Rate limit: max 1 heartbeat per 10 seconds
        const now = Date.now();
        const lastTime = heartbeatLimits.get(sessionId) || 0;
        if (now - lastTime < 10000) {
            return res.json({ ok: true, throttled: true });
        }
        heartbeatLimits.set(sessionId, now);

        // Verify session ownership
        const sessionRes = await db.query(
            'SELECT * FROM proctoring_sessions WHERE id = $1 AND student_id = $2 AND status = $3',
            [sessionId, req.user.id, 'active']
        );
        if (sessionRes.rows.length === 0) return res.status(404).json({ error: 'Session not found or closed' });

        // Add heartbeat event
        await db.query(`
            INSERT INTO proctoring_events (session_id, type, payload)
            VALUES ($1, 'heartbeat', $2)
        `, [sessionId, JSON.stringify({ ts: new Date().toISOString() })]);

        res.json({ ok: true });

    } catch (err) {
        console.error('[Proctoring Heartbeat Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/proctoring/:sessionId/focus
router.post('/:sessionId/focus', requireAuth, async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { state } = req.body; // 'blur' | 'focus'

        const sessionRes = await db.query(
            'SELECT * FROM proctoring_sessions WHERE id = $1 AND student_id = $2 AND status = $3',
            [sessionId, req.user.id, 'active']
        );
        if (sessionRes.rows.length === 0) return res.status(404).json({ error: 'Session not found' });

        await db.query(`
            INSERT INTO proctoring_events (session_id, type, payload)
            VALUES ($1, 'focus_change', $2)
        `, [sessionId, JSON.stringify({ state, ts: new Date().toISOString() })]);

        res.json({ ok: true });

    } catch (err) {
        console.error('[Proctoring Focus Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/proctoring/:sessionId/snapshot/presign
router.post('/:sessionId/snapshot/presign', requireAuth, async (req, res) => {
    try {
        const { sessionId } = req.params;

        const sessionRes = await db.query(
            'SELECT * FROM proctoring_sessions WHERE id = $1 AND student_id = $2 AND status = $3',
            [sessionId, req.user.id, 'active']
        );
        if (sessionRes.rows.length === 0) return res.status(404).json({ error: 'Session not found' });

        const objectKey = `proctoring/${sessionId}/${uuidv4()}.jpg`;
        const uploadUrl = await minio.getPresignedUploadUrl(objectKey, 'image/jpeg');

        res.json({ objectKey, uploadUrl });

    } catch (err) {
        console.error('[Proctoring Presign Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/proctoring/:sessionId/snapshot/commit
router.post('/:sessionId/snapshot/commit', requireAuth, async (req, res) => {
    try {
        const { sessionId } = req.params;
        const { objectKey, metadata } = req.body;

        if (!objectKey) return res.status(400).json({ error: 'objectKey required' });

        const sessionRes = await db.query(
            'SELECT * FROM proctoring_sessions WHERE id = $1 AND student_id = $2 AND status = $3',
            [sessionId, req.user.id, 'active']
        );
        if (sessionRes.rows.length === 0) return res.status(404).json({ error: 'Session not found' });

        await db.query(`
            INSERT INTO proctoring_events (session_id, type, object_key, payload)
            VALUES ($1, 'snapshot', $2, $3)
        `, [sessionId, objectKey, JSON.stringify(metadata || {})]);

        console.log(`[Proctoring] Snapshot committed: ${objectKey}`);
        res.json({ ok: true });

    } catch (err) {
        console.error('[Proctoring Snapshot Commit Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/proctoring/:sessionId/close
router.post('/:sessionId/close', requireAuth, async (req, res) => {
    try {
        const { sessionId } = req.params;

        // Students can close their own, staff can close any
        let query, params;
        if (req.user.role === 'student') {
            query = 'UPDATE proctoring_sessions SET status = $1, closed_at = NOW() WHERE id = $2 AND student_id = $3 RETURNING *';
            params = ['closed', sessionId, req.user.id];
        } else {
            query = 'UPDATE proctoring_sessions SET status = $1, closed_at = NOW() WHERE id = $2 RETURNING *';
            params = ['closed', sessionId];
        }

        const result = await db.query(query, params);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Session not found' });

        console.log(`[Proctoring] Session closed: ${sessionId}`);
        res.json(result.rows[0]);

    } catch (err) {
        console.error('[Proctoring Close Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// ==================== STAFF ENDPOINTS ====================

// GET /api/proctoring/exams/:examId/sessions - List sessions for exam
router.get('/exams/:examId/sessions', requireAuth, async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    try {
        const { examId } = req.params;

        // Get exam for RBAC check
        const examRes = await db.query('SELECT * FROM exams WHERE id = $1', [examId]);
        if (examRes.rows.length === 0) return res.status(404).json({ error: 'Exam not found' });
        const exam = examRes.rows[0];

        // RBAC: Instructor must be enrolled in course
        if (req.user.role === 'instructor') {
            const enrollRes = await db.query(
                "SELECT * FROM enrollments WHERE course_id = $1 AND user_id = $2 AND role_in_course = 'instructor'",
                [exam.course_id, req.user.id]
            );
            if (enrollRes.rows.length === 0) return res.status(403).json({ error: 'Forbidden' });
        }

        const result = await db.query(`
            SELECT ps.*, u.name as student_name, u.email as student_email,
                   (SELECT COUNT(*) FROM proctoring_events WHERE session_id = ps.id) as event_count
            FROM proctoring_sessions ps
            JOIN users u ON ps.student_id = u.id
            WHERE ps.exam_id = $1
            ORDER BY ps.started_at DESC
        `, [examId]);

        res.json(result.rows);

    } catch (err) {
        console.error('[Proctoring Sessions List Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/proctoring/sessions/:sessionId/events
router.get('/sessions/:sessionId/events', requireAuth, async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    try {
        const { sessionId } = req.params;

        // Get session for RBAC
        const sessionRes = await db.query('SELECT * FROM proctoring_sessions WHERE id = $1', [sessionId]);
        if (sessionRes.rows.length === 0) return res.status(404).json({ error: 'Session not found' });
        const session = sessionRes.rows[0];

        // RBAC check
        if (req.user.role === 'instructor') {
            const enrollRes = await db.query(
                "SELECT * FROM enrollments WHERE course_id = $1 AND user_id = $2 AND role_in_course = 'instructor'",
                [session.course_id, req.user.id]
            );
            if (enrollRes.rows.length === 0) return res.status(403).json({ error: 'Forbidden' });
        }

        const eventsRes = await db.query(`
            SELECT * FROM proctoring_events
            WHERE session_id = $1
            ORDER BY created_at ASC
        `, [sessionId]);

        // Add presigned URLs for snapshots
        const events = await Promise.all(eventsRes.rows.map(async (e) => {
            if (e.type === 'snapshot' && e.object_key) {
                try {
                    e.downloadUrl = await minio.getPresignedDownloadUrl(e.object_key);
                } catch (err) {
                    e.downloadUrl = null;
                }
            }
            return e;
        }));

        res.json({ session, events });

    } catch (err) {
        console.error('[Proctoring Events Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/proctoring/sessions/:sessionId/flag - Staff adds manual flag
router.post('/sessions/:sessionId/flag', requireAuth, async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    try {
        const { sessionId } = req.params;
        const { reason } = req.body;

        const sessionRes = await db.query('SELECT * FROM proctoring_sessions WHERE id = $1', [sessionId]);
        if (sessionRes.rows.length === 0) return res.status(404).json({ error: 'Session not found' });

        await db.query(`
            INSERT INTO proctoring_events (session_id, type, payload)
            VALUES ($1, 'manual_flag', $2)
        `, [sessionId, JSON.stringify({ reason, flaggedBy: req.user.id, ts: new Date().toISOString() })]);

        console.log(`[Proctoring] Manual flag added to session ${sessionId}`);
        res.json({ ok: true });

    } catch (err) {
        console.error('[Proctoring Flag Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;

