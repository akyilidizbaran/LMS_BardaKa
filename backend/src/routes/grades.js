/**
 * grades.js - Gradebook API Routes
 * 
 * Endpoints for managing student grades.
 * RBAC: admin/instructor can create/update, students can only view their own.
 */
const express = require('express');
const router = express.Router();
const { z } = require('zod');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

// Apply auth to all routes
router.use(requireAuth);

// ------------------------------------------------------------------
// VALIDATION SCHEMAS
// ------------------------------------------------------------------

const gradeCreateSchema = z.object({
    courseId: z.string().uuid(),
    studentId: z.string().min(1),
    sourceType: z.enum(['exam', 'assignment', 'manual']),
    sourceId: z.preprocess(val => val === '' ? null : val, z.string().uuid().optional().nullable()),
    score: z.number(),
    maxScore: z.preprocess(val => val === '' ? null : val, z.number().optional().nullable()),
    feedback: z.preprocess(val => val === '' ? null : val, z.string().optional().nullable())
});

const gradeUpdateSchema = z.object({
    score: z.number().optional(),
    maxScore: z.preprocess(val => val === '' ? null : val, z.number().optional().nullable()),
    feedback: z.preprocess(val => val === '' ? null : val, z.string().optional().nullable())
});

// ------------------------------------------------------------------
// GRADE ENDPOINTS
// ------------------------------------------------------------------

/**
 * GET /api/grades
 * Query params: courseId (required)
 * - Admin/Instructor: list all grades for course
 * - Student: list only own grades
 */
router.get('/', async (req, res) => {
    try {
        const { courseId } = req.query;

        if (!courseId) {
            return res.status(400).json({ error: 'courseId is required' });
        }

        const isStaff = ['admin', 'instructor'].includes(req.user.role);

        let query, params;

        if (isStaff) {
            // Staff sees all grades for the course
            query = `
                SELECT g.*, u.name as student_name, u.email as student_email,
                       gb.name as grader_name,
                       COALESCE(e.title, a.title) as source_title
                FROM grades g
                LEFT JOIN users u ON g.student_id = u.id
                LEFT JOIN users gb ON g.graded_by = gb.id
                LEFT JOIN exams e ON g.source_type = 'exam' AND g.source_id = e.id
                LEFT JOIN assignments a ON g.source_type = 'assignment' AND g.source_id = a.id
                WHERE g.course_id = $1
                ORDER BY u.name, g.created_at DESC
            `;
            params = [courseId];
        } else {
            // Student sees only their own grades
            query = `
                SELECT g.*, gb.name as grader_name
                FROM grades g
                LEFT JOIN users gb ON g.graded_by = gb.id
                WHERE g.course_id = $1 AND g.student_id = $2
                ORDER BY g.created_at DESC
            `;
            params = [courseId, req.user.id];
        }

        const result = await db.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('Get grades error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * GET /api/grades/me
 * Convenience endpoint for students to get their own grades
 * Query params: courseId (optional - if not provided, returns all grades)
 */
router.get('/me', async (req, res) => {
    try {
        const { courseId } = req.query;

        let query, params;

        if (courseId) {
            query = `
                SELECT g.*, c.title as course_title, gb.name as grader_name,
                       COALESCE(e.title, a.title) as source_title
                FROM grades g
                LEFT JOIN courses c ON g.course_id = c.id
                LEFT JOIN users gb ON g.graded_by = gb.id
                LEFT JOIN exams e ON g.source_type = 'exam' AND g.source_id = e.id
                LEFT JOIN assignments a ON g.source_type = 'assignment' AND g.source_id = a.id
                WHERE g.student_id = $1 AND g.course_id = $2
                ORDER BY g.created_at DESC
            `;
            params = [req.user.id, courseId];
        } else {
            query = `
                SELECT g.*, c.title as course_title, gb.name as grader_name,
                       COALESCE(e.title, a.title) as source_title
                FROM grades g
                LEFT JOIN courses c ON g.course_id = c.id
                LEFT JOIN users gb ON g.graded_by = gb.id
                LEFT JOIN exams e ON g.source_type = 'exam' AND g.source_id = e.id
                LEFT JOIN assignments a ON g.source_type = 'assignment' AND g.source_id = a.id
                WHERE g.student_id = $1
                ORDER BY c.title, g.created_at DESC
            `;
            params = [req.user.id];
        }

        const result = await db.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('Get my grades error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * POST /api/grades
 * Create a new grade (admin/instructor only)
 */
router.post('/', requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const data = gradeCreateSchema.parse(req.body);

        const result = await db.query(
            `INSERT INTO grades 
             (course_id, student_id, source_type, source_id, score, max_score, feedback, graded_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING *`,
            [data.courseId, data.studentId, data.sourceType, data.sourceId || null,
            data.score, data.maxScore || null, data.feedback || null, req.user.id]
        );

        res.status(201).json(result.rows[0]);
    } catch (err) {
        if (err instanceof z.ZodError) {
            return res.status(400).json({ error: err.errors[0].message });
        }
        if (err.code === '23505') { // unique violation
            return res.status(400).json({ error: 'Grade already exists for this source' });
        }
        if (err.code === '23503') { // FK violation
            return res.status(400).json({ error: 'Invalid course or student ID' });
        }
        console.error('Create grade error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * GET /api/grades/:id
 * Get a single grade
 */
router.get('/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const isStaff = ['admin', 'instructor'].includes(req.user.role);

        let query, params;

        if (isStaff) {
            query = `
                SELECT g.*, u.name as student_name, u.email as student_email,
                       gb.name as grader_name
                FROM grades g
                LEFT JOIN users u ON g.student_id = u.id
                LEFT JOIN users gb ON g.graded_by = gb.id
                WHERE g.id = $1
            `;
            params = [id];
        } else {
            // Student can only see own grade
            query = `
                SELECT g.*, gb.name as grader_name
                FROM grades g
                LEFT JOIN users gb ON g.graded_by = gb.id
                WHERE g.id = $1 AND g.student_id = $2
            `;
            params = [id, req.user.id];
        }

        const result = await db.query(query, params);

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Grade not found' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error('Get grade error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * PATCH /api/grades/:id
 * Update a grade (admin/instructor only)
 */
router.patch('/:id', requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const { id } = req.params;
        const data = gradeUpdateSchema.parse(req.body);

        // Build dynamic update query
        const updates = [];
        const params = [];
        let paramIdx = 1;

        if (data.score !== undefined) {
            updates.push(`score = $${paramIdx++}`);
            params.push(data.score);
        }
        if (data.maxScore !== undefined) {
            updates.push(`max_score = $${paramIdx++}`);
            params.push(data.maxScore);
        }
        if (data.feedback !== undefined) {
            updates.push(`feedback = $${paramIdx++}`);
            params.push(data.feedback);
        }

        if (updates.length === 0) {
            return res.status(400).json({ error: 'No fields to update' });
        }

        updates.push(`updated_at = NOW()`);
        updates.push(`graded_by = $${paramIdx++}`);
        params.push(req.user.id);
        params.push(id);

        const result = await db.query(
            `UPDATE grades SET ${updates.join(', ')} WHERE id = $${paramIdx} RETURNING *`,
            params
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Grade not found' });
        }

        res.json(result.rows[0]);
    } catch (err) {
        if (err instanceof z.ZodError) {
            return res.status(400).json({ error: err.errors[0].message });
        }
        console.error('Update grade error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * DELETE /api/grades/:id
 * Delete a grade (admin/instructor only)
 */
router.delete('/:id', requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const { id } = req.params;

        const result = await db.query(
            'DELETE FROM grades WHERE id = $1 RETURNING id',
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Grade not found' });
        }

        res.json({ deleted: true, id });
    } catch (err) {
        console.error('Delete grade error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
