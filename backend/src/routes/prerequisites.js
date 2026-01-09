/**
 * Prerequisites API Routes
 * CRUD operations for managing prerequisite relationships
 */

const express = require('express');
const router = express.Router();
const { requireAuth, requireRole } = require('../middleware/auth');
const prerequisiteService = require('../services/prerequisiteService');
const db = require('../db');

/**
 * GET /api/prerequisites
 * Get prerequisites for a target
 * Query: targetType, targetId
 */
router.get('/', requireAuth, async (req, res) => {
    try {
        const { targetType, targetId } = req.query;

        if (!targetType || !targetId) {
            return res.status(400).json({ error: 'targetType and targetId required' });
        }

        if (!['course', 'exam'].includes(targetType)) {
            return res.status(400).json({ error: 'Invalid targetType' });
        }

        const prerequisites = await prerequisiteService.getPrerequisites(targetType, targetId);
        res.json({ prerequisites });
    } catch (err) {
        console.error('Get prerequisites error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * GET /api/prerequisites/check
 * Check if current user meets prerequisites
 * Query: targetType, targetId
 */
router.get('/check', requireAuth, async (req, res) => {
    try {
        const { targetType, targetId } = req.query;

        if (!targetType || !targetId) {
            return res.status(400).json({ error: 'targetType and targetId required' });
        }

        const result = await prerequisiteService.checkPrerequisites(
            req.user.id,
            targetType,
            targetId
        );

        res.json(result);
    } catch (err) {
        console.error('Check prerequisites error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * POST /api/prerequisites
 * Add a new prerequisite
 * Body: { targetType, targetId, prereqType, prereqId }
 */
router.post('/', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const { targetType, targetId, prereqType, prereqId } = req.body;

        // Validate required fields
        if (!targetType || !targetId || !prereqType || !prereqId) {
            return res.status(400).json({
                error: 'Missing required fields: targetType, targetId, prereqType, prereqId'
            });
        }

        // Validate types
        if (!['course', 'exam'].includes(targetType)) {
            return res.status(400).json({ error: 'Invalid targetType' });
        }
        if (!['course', 'exam', 'material'].includes(prereqType)) {
            return res.status(400).json({ error: 'Invalid prereqType' });
        }

        // Verify ownership (instructor must own the target)
        if (req.user.role !== 'admin') {
            const isOwner = await checkOwnership(req.user.id, targetType, targetId);
            if (!isOwner) {
                return res.status(403).json({ error: 'Forbidden: You do not own this resource' });
            }
        }

        // Verify prerequisite exists
        const prereqExists = await checkEntityExists(prereqType, prereqId);
        if (!prereqExists) {
            return res.status(404).json({ error: 'Prerequisite entity not found' });
        }

        // Add prerequisite
        const prerequisite = await prerequisiteService.addPrerequisite({
            targetType,
            targetId,
            prereqType,
            prereqId,
            createdBy: req.user.id
        });

        res.status(201).json({ ok: true, prerequisite });
    } catch (err) {
        console.error('Add prerequisite error:', err);

        if (err.message.includes('Circular dependency')) {
            return res.status(400).json({ error: err.message, code: 'CIRCULAR_DEPENDENCY' });
        }
        if (err.message.includes('own prerequisite')) {
            return res.status(400).json({ error: err.message, code: 'SELF_REFERENCE' });
        }
        if (err.code === '23505') { // Unique violation
            return res.status(409).json({ error: 'This prerequisite already exists' });
        }

        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * DELETE /api/prerequisites/:id
 * Remove a prerequisite
 */
router.delete('/:id', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const { id } = req.params;

        // Get prerequisite first to check ownership
        const prereq = await prerequisiteService.getPrerequisiteById(id);
        if (!prereq) {
            return res.status(404).json({ error: 'Prerequisite not found' });
        }

        // Verify ownership
        if (req.user.role !== 'admin') {
            const isOwner = await checkOwnership(req.user.id, prereq.target_type, prereq.target_id);
            if (!isOwner) {
                return res.status(403).json({ error: 'Forbidden' });
            }
        }

        await prerequisiteService.removePrerequisite(id);
        res.json({ ok: true, deleted: id });
    } catch (err) {
        console.error('Delete prerequisite error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * POST /api/prerequisites/complete-course
 * Mark a course as completed for a user (instructor/admin only)
 * Body: { userId, courseId, notes? }
 */
router.post('/complete-course', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const { userId, courseId, notes } = req.body;

        if (!userId || !courseId) {
            return res.status(400).json({ error: 'userId and courseId required' });
        }

        const completion = await prerequisiteService.markCourseCompleted(
            userId,
            courseId,
            req.user.id,
            notes
        );

        res.status(201).json({ ok: true, completion });
    } catch (err) {
        console.error('Complete course error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * GET /api/prerequisites/available
 * Get available items that can be set as prerequisites for a target
 * Query: targetType, targetId, courseId (for filtering)
 */
router.get('/available', requireAuth, async (req, res) => {
    try {
        const { targetType, targetId, courseId } = req.query;

        // Get courses (exclude target if it's a course)
        let coursesQuery = 'SELECT id, title, code FROM courses ORDER BY title';
        const courses = (await db.query(coursesQuery)).rows;

        // Get exams (optionally filter by courseId)
        let examsQuery = 'SELECT id, title, course_id FROM exams WHERE status = $1';
        const examsParams = ['published'];
        if (courseId) {
            examsQuery += ' AND course_id = $2';
            examsParams.push(courseId);
        }
        examsQuery += ' ORDER BY title';
        const exams = (await db.query(examsQuery, examsParams)).rows;

        // Get materials (optionally filter by courseId)
        let materialsQuery = 'SELECT id, title, course_id FROM materials';
        const materialsParams = [];
        if (courseId) {
            materialsQuery += ' WHERE course_id = $1';
            materialsParams.push(courseId);
        }
        materialsQuery += ' ORDER BY title';
        const materials = (await db.query(materialsQuery, materialsParams)).rows;

        // Filter out the target itself
        const filteredCourses = targetType === 'course'
            ? courses.filter(c => c.id !== targetId)
            : courses;
        const filteredExams = targetType === 'exam'
            ? exams.filter(e => e.id !== targetId)
            : exams;

        res.json({
            courses: filteredCourses,
            exams: filteredExams,
            materials
        });
    } catch (err) {
        console.error('Get available prerequisites error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// Helper: Check if user owns a course or exam
async function checkOwnership(userId, targetType, targetId) {
    if (targetType === 'course') {
        // Check if user is instructor in this course
        const result = await db.query(
            `SELECT 1 FROM enrollments 
             WHERE user_id = $1 AND course_id = $2 AND role_in_course = 'instructor'`,
            [userId, targetId]
        );
        return result.rows.length > 0;
    } else if (targetType === 'exam') {
        // Check if user created the exam or is instructor in the exam's course
        const result = await db.query(
            `SELECT 1 FROM exams e
             LEFT JOIN enrollments en ON en.course_id = e.course_id
             WHERE e.id = $1 AND (e.created_by = $2 OR (en.user_id = $2 AND en.role_in_course = 'instructor'))`,
            [targetId, userId]
        );
        return result.rows.length > 0;
    }
    return false;
}

// Helper: Check if entity exists
async function checkEntityExists(type, id) {
    let table;
    switch (type) {
        case 'course': table = 'courses'; break;
        case 'exam': table = 'exams'; break;
        case 'material': table = 'materials'; break;
        default: return false;
    }
    const result = await db.query(`SELECT 1 FROM ${table} WHERE id = $1`, [id]);
    return result.rows.length > 0;
}

module.exports = router;
