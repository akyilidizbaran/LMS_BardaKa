const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requireSEB } = require('../middleware/seb');

// Helper to calculate score
const calculateScore = async (sessionId) => {
    // Calculate total score based on correct answers
    // Update session score_total
    const res = await db.query(`
        WITH scored_answers AS (
            SELECT 
                ea.id,
                ea.selected_choice_key,
                q.correct_choice_key,
                q.points,
                CASE WHEN ea.selected_choice_key = q.correct_choice_key THEN q.points ELSE 0 END as earned
            FROM exam_answers ea
            JOIN questions q ON ea.question_id = q.id
            WHERE ea.session_id = $1
        )
        SELECT SUM(earned) as total FROM scored_answers
    `, [sessionId]);

    const total = res.rows[0].total || 0;

    // Update session
    await db.query('UPDATE exam_sessions SET score_total = $1 WHERE id = $2', [total, sessionId]);
    return total;
};

// GET /api/exam/config (Public, Static)
router.get('/config', (req, res) => {
    try {
        let configPath = path.join(__dirname, '..', '..', 'assets', 'seb', 'lms_exam.seb');
        if (!fs.existsSync(configPath)) {
            configPath = path.join('/app', 'assets', 'seb', 'lms_exam.seb');
        }

        if (!fs.existsSync(configPath)) {
            console.error(`SEB Config missing at ${configPath}`);
            return res.status(500).json({ error: 'Configuration file missing' });
        }

        const stats = fs.statSync(configPath);
        if (stats.size < 200) {
            console.error(`SEB Config invalid (too small)`);
            return res.status(500).json({ error: 'Invalid configuration file' });
        }

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Disposition', 'attachment; filename="lms_exam.seb"');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Length', stats.size);

        const stream = fs.createReadStream(configPath);
        stream.pipe(res);
    } catch (err) {
        console.error('SEB Serve Error:', err);
        res.status(500).json({ error: 'Failed to serve configuration' });
    }
});

// ------------------------------------------------------------------
// PROTECTED ROUTES (SEB + Auth)
// ------------------------------------------------------------------

router.use(requireSEB);
router.use(requireAuth);

// GET /api/exam/active
// Returns validation that SEB session is active and user is logged in.
// Also returns any "ACTIVE" exam metadata (e.g. the General Knowledge Demo)
router.get('/active', async (req, res) => {
    try {
        // Find the active exam (Demo one usually)
        const r = await db.query("SELECT id, title, description, duration_seconds FROM exams WHERE title = 'General Knowledge Demo' LIMIT 1");
        if (r.rows.length === 0) return res.status(404).json({ error: 'No active exam found' });

        const exam = r.rows[0];

        // Check if session exists
        const sRes = await db.query(
            "SELECT id, status, started_at, ends_at FROM exam_sessions WHERE exam_id = $1 AND user_id = $2 ORDER BY started_at DESC LIMIT 1",
            [exam.id, req.user.id]
        );

        const session = sRes.rows[0] || null;

        res.json({
            status: 'active', // System status
            user: { id: req.user.id, email: req.user.email },
            exam,
            session
        });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/exam/start
// Starts the exam session
router.post('/start', async (req, res) => {
    try {
        const { examId } = req.body;
        if (!examId) return res.status(400).json({ error: 'examId required' });

        // Get exam details
        const eRes = await db.query("SELECT duration_seconds FROM exams WHERE id = $1", [examId]);
        if (eRes.rows.length === 0) return res.status(404).json({ error: 'Exam not found' });
        const duration = eRes.rows[0].duration_seconds;

        // Create or Get Session
        // UPSERT ish:
        const check = await db.query("SELECT * FROM exam_sessions WHERE exam_id = $1 AND user_id = $2", [examId, req.user.id]);
        if (check.rows.length > 0) {
            return res.json({ session: check.rows[0], resumed: true });
        }

        const id = uuidv4();
        const now = new Date();
        const endsAt = new Date(now.getTime() + duration * 1000);

        const insert = await db.query(
            `INSERT INTO exam_sessions (id, exam_id, user_id, status, started_at, ends_at) 
             VALUES ($1, $2, $3, 'started', $4, $5) RETURNING *`,
            [id, examId, req.user.id, now, endsAt]
        );

        res.status(201).json({ session: insert.rows[0], resumed: false });

    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Start failed' });
    }
});

// GET /api/exam/session
// Get Questions and current answers (for resuming)
router.get('/session', async (req, res) => {
    try {
        // Assume single active exam for demo context or we need examId query param
        // We'll look for the latest 'started' session for this user
        const sRes = await db.query(
            "SELECT * FROM exam_sessions WHERE user_id = $1 AND status = 'started' ORDER BY started_at DESC LIMIT 1",
            [req.user.id]
        );

        if (sRes.rows.length === 0) {
            return res.status(404).json({ error: 'No active session' });
        }
        const session = sRes.rows[0];

        // Check expiry
        if (new Date() > new Date(session.ends_at)) {
            // Auto submit? Or just inform
            // Let's just create 'Time Expired'
            // await db.query("UPDATE exam_sessions SET status = 'submitted' WHERE id = $1", [session.id]);
            // return res.status(403).json({ error: 'Time expired' });
            // We allow fetching questions to render "Time's up" properly
        }

        // Get Questions (Hide Correct Answer!)
        const qRes = await db.query(
            "SELECT id, prompt, choices_json, order_index FROM questions WHERE exam_id = $1 ORDER BY order_index ASC",
            [session.exam_id]
        );

        // Get saved answers
        const aRes = await db.query(
            "SELECT question_id, selected_choice_key FROM exam_answers WHERE session_id = $1",
            [session.id]
        );
        const answers = {};
        aRes.rows.forEach(r => answers[r.question_id] = r.selected_choice_key);

        res.json({
            session,
            questions: qRes.rows,
            answers
        });

    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Session fetch failed' });
    }
});

// POST /api/exam/answer
router.post('/answer', async (req, res) => {
    try {
        const { questionId, choiceKey } = req.body;
        // Find active session
        const sRes = await db.query(
            "SELECT id, status, ends_at FROM exam_sessions WHERE user_id = $1 AND status = 'started' ORDER BY started_at DESC LIMIT 1",
            [req.user.id]
        );
        if (sRes.rows.length === 0) return res.status(403).json({ error: 'No active session' });
        const session = sRes.rows[0];

        if (new Date() > new Date(session.ends_at)) {
            return res.status(403).json({ error: 'Time expired' });
        }

        // Upsert Answer
        // Check if exists first (or ON CONFLICT if PG version supports unique constraint on session_id, question_id... I added it in migration)
        const ansId = uuidv4();

        // Using "ON CONFLICT (session_id, question_id) DO UPDATE"
        await db.query(
            `INSERT INTO exam_answers (id, session_id, question_id, selected_choice_key, answered_at)
             VALUES ($1, $2, $3, $4, NOW())
             ON CONFLICT (session_id, question_id) 
             DO UPDATE SET selected_choice_key = $4, answered_at = NOW()`,
            [ansId, session.id, questionId, choiceKey]
        );

        res.json({ ok: true });

    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Save failed' });
    }
});

// POST /api/exam/submit
router.post('/submit', async (req, res) => {
    try {
        // Find active session
        const sRes = await db.query(
            "SELECT id FROM exam_sessions WHERE user_id = $1 AND status = 'started' ORDER BY started_at DESC LIMIT 1",
            [req.user.id]
        );
        if (sRes.rows.length === 0) return res.status(400).json({ error: 'No active session to submit' });
        const session = sRes.rows[0];

        // Mark submitted
        await db.query("UPDATE exam_sessions SET status = 'submitted', submitted_at = NOW() WHERE id = $1", [session.id]);

        // Score it
        const score = await calculateScore(session.id);

        res.json({ ok: true, score });

    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Submit failed' });
    }
});

// GET /api/exam/result
router.get('/result', async (req, res) => {
    try {
        const sRes = await db.query(
            "SELECT * FROM exam_sessions WHERE user_id = $1 AND status = 'submitted' ORDER BY submitted_at DESC LIMIT 1",
            [req.user.id]
        );
        if (sRes.rows.length === 0) return res.status(404).json({ error: 'No result found' });
        const session = sRes.rows[0];

        res.json({
            session,
            message: 'Exam Completed'
        });

    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'Result fetch failed' });
    }
});

module.exports = router;
