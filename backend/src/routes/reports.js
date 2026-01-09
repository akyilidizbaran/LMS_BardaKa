const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

// Helper: Check instructor access to course
const checkCourseAccess = async (req, courseId) => {
    if (req.user.role === 'admin') return true;
    if (req.user.role === 'instructor') {
        const enrollRes = await db.query(
            "SELECT * FROM enrollments WHERE course_id = $1 AND user_id = $2 AND role_in_course = 'instructor'",
            [courseId, req.user.id]
        );
        return enrollRes.rows.length > 0;
    }
    return false;
};

// GET /api/reports/course/:courseId/grade-summary
// Returns grade distributions per student, per exam, per assignment
router.get('/course/:courseId/grade-summary', requireAuth, async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    try {
        const { courseId } = req.params;

        // RBAC check
        const hasAccess = await checkCourseAccess(req, courseId);
        if (!hasAccess) return res.status(403).json({ error: 'Forbidden' });

        // Get course info
        const courseRes = await db.query('SELECT * FROM courses WHERE id = $1', [courseId]);
        if (courseRes.rows.length === 0) return res.status(404).json({ error: 'Course not found' });
        const course = courseRes.rows[0];

        // Per-student grade totals
        const studentGrades = await db.query(`
            SELECT 
                g.student_id,
                u.name as student_name,
                u.email as student_email,
                COUNT(*) as grade_count,
                SUM(g.score) as total_score,
                SUM(g.max_score) as total_max_score,
                ROUND(AVG(g.score * 100.0 / NULLIF(g.max_score, 0)), 2) as avg_percentage
            FROM grades g
            JOIN users u ON g.student_id = u.id
            WHERE g.course_id = $1
            GROUP BY g.student_id, u.name, u.email
            ORDER BY u.name
        `, [courseId]);

        // Per-exam averages
        const examAverages = await db.query(`
            SELECT 
                e.id as exam_id,
                e.title as exam_title,
                COUNT(DISTINCT g.student_id) as student_count,
                ROUND(AVG(g.score), 2) as avg_score,
                MAX(g.max_score) as max_score,
                ROUND(AVG(g.score * 100.0 / NULLIF(g.max_score, 0)), 2) as avg_percentage
            FROM exams e
            LEFT JOIN grades g ON g.source_type = 'exam' AND g.source_id = e.id
            WHERE e.course_id = $1
            GROUP BY e.id, e.title
            ORDER BY e.title
        `, [courseId]);

        // Per-assignment averages
        const assignmentAverages = await db.query(`
            SELECT 
                a.id as assignment_id,
                a.title as assignment_title,
                COUNT(DISTINCT g.student_id) as student_count,
                ROUND(AVG(g.score), 2) as avg_score,
                MAX(g.max_score) as max_score,
                ROUND(AVG(g.score * 100.0 / NULLIF(g.max_score, 0)), 2) as avg_percentage
            FROM assignments a
            LEFT JOIN grades g ON g.source_type = 'assignment' AND g.source_id = a.id
            WHERE a.course_id = $1
            GROUP BY a.id, a.title
            ORDER BY a.title
        `, [courseId]);

        res.json({
            course,
            studentGrades: studentGrades.rows,
            examAverages: examAverages.rows,
            assignmentAverages: assignmentAverages.rows
        });

    } catch (err) {
        console.error('[Reports Grade Summary Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/reports/exam/:examId/item-analysis
// Returns per-question statistics
router.get('/exam/:examId/item-analysis', requireAuth, async (req, res) => {
    if (req.user.role === 'student') return res.status(403).json({ error: 'Forbidden' });

    try {
        const { examId } = req.params;

        // Get exam for RBAC
        const examRes = await db.query('SELECT * FROM exams WHERE id = $1', [examId]);
        if (examRes.rows.length === 0) return res.status(404).json({ error: 'Exam not found' });
        const exam = examRes.rows[0];

        // RBAC check
        const hasAccess = await checkCourseAccess(req, exam.course_id);
        if (!hasAccess) return res.status(403).json({ error: 'Forbidden' });

        // Get item analysis
        const itemAnalysis = await db.query(`
            SELECT 
                eq.qbank_question_id as question_id,
                qb.prompt,
                qb.type,
                eq.points as max_points,
                COUNT(eaa.id) as attempt_count,
                SUM(CASE WHEN eaa.is_correct THEN 1 ELSE 0 END) as correct_count,
                ROUND(
                    SUM(CASE WHEN eaa.is_correct THEN 1 ELSE 0 END) * 100.0 / NULLIF(COUNT(eaa.id), 0), 
                    2
                ) as correct_rate,
                ROUND(AVG(eaa.points_awarded), 2) as avg_points
            FROM exam_questions eq
            JOIN question_bank_questions qb ON eq.qbank_question_id = qb.id
            LEFT JOIN exam_attempt_answers eaa ON eaa.qbank_question_id = eq.qbank_question_id
            LEFT JOIN exam_attempts ea ON eaa.attempt_id = ea.id AND ea.exam_id = $1
            WHERE eq.exam_id = $1
            GROUP BY eq.qbank_question_id, qb.prompt, qb.type, eq.points, eq.position
            ORDER BY eq.position
        `, [examId]);

        // Get choice distribution for each question
        const choiceDistribution = await db.query(`
            SELECT 
                eaa.qbank_question_id as question_id,
                eaa.selected_key,
                COUNT(*) as count
            FROM exam_attempt_answers eaa
            JOIN exam_attempts ea ON eaa.attempt_id = ea.id
            WHERE ea.exam_id = $1
            GROUP BY eaa.qbank_question_id, eaa.selected_key
            ORDER BY eaa.qbank_question_id, count DESC
        `, [examId]);

        // Group choice distribution by question
        const choicesByQuestion = {};
        choiceDistribution.rows.forEach(row => {
            if (!choicesByQuestion[row.question_id]) {
                choicesByQuestion[row.question_id] = [];
            }
            choicesByQuestion[row.question_id].push({
                key: row.selected_key,
                count: parseInt(row.count)
            });
        });

        // Add choice distribution to item analysis
        const items = itemAnalysis.rows.map(item => ({
            ...item,
            chosenCountsByKey: choicesByQuestion[item.question_id] || []
        }));

        res.json({
            exam,
            items
        });

    } catch (err) {
        console.error('[Reports Item Analysis Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
