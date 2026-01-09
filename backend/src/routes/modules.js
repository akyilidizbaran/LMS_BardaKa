/**
 * Course Modules API Routes
 * CRUD operations and drag-and-drop reordering for course modules
 */

const express = require('express');
const router = express.Router();
const { requireAuth, requireRole } = require('../middleware/auth');
const db = require('../db');

/**
 * GET /api/courses/:courseId/modules
 * Get all modules for a course (ordered by position)
 */
router.get('/:courseId/modules', requireAuth, async (req, res) => {
    try {
        const { courseId } = req.params;
        const { includeMaterials } = req.query;

        // Get modules ordered by position
        const modulesResult = await db.query(
            `SELECT * FROM course_modules 
             WHERE course_id = $1 
             ORDER BY position ASC, id ASC`,
            [courseId]
        );

        let modules = modulesResult.rows;

        // Optionally include materials for each module
        if (includeMaterials === 'true') {
            for (let i = 0; i < modules.length; i++) {
                const materialsResult = await db.query(
                    `SELECT * FROM materials 
                     WHERE module_id = $1 
                     ORDER BY position ASC, id ASC`,
                    [modules[i].id]
                );
                modules[i].materials = materialsResult.rows;
            }

            // Also get unassigned materials (no module)
            const unassignedResult = await db.query(
                `SELECT * FROM materials 
                 WHERE course_id = $1 AND module_id IS NULL 
                 ORDER BY position ASC, id ASC`,
                [courseId]
            );
            modules.unshift({
                id: null,
                title: 'Unassigned Materials',
                position: -1,
                materials: unassignedResult.rows
            });
        }

        res.json({ modules });
    } catch (err) {
        console.error('Get modules error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * POST /api/courses/:courseId/modules
 * Create a new module
 */
router.post('/:courseId/modules', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const { courseId } = req.params;
        const { title, description } = req.body;

        if (!title) {
            return res.status(400).json({ error: 'Title is required' });
        }

        // Check ownership
        if (req.user.role !== 'admin') {
            const ownerCheck = await db.query(
                `SELECT 1 FROM enrollments 
                 WHERE user_id = $1 AND course_id = $2 AND role_in_course = 'instructor'`,
                [req.user.id, courseId]
            );
            if (ownerCheck.rows.length === 0) {
                return res.status(403).json({ error: 'Forbidden: Not course instructor' });
            }
        }

        // Get next position
        const posResult = await db.query(
            'SELECT COALESCE(MAX(position), -1) + 1 as next_pos FROM course_modules WHERE course_id = $1',
            [courseId]
        );
        const nextPos = posResult.rows[0].next_pos;

        // Create module
        const result = await db.query(
            `INSERT INTO course_modules (course_id, title, description, position, created_by)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING *`,
            [courseId, title, description || null, nextPos, req.user.id]
        );

        res.status(201).json({ ok: true, module: result.rows[0] });
    } catch (err) {
        console.error('Create module error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * PATCH /api/courses/:courseId/modules/:moduleId
 * Update a module
 */
router.patch('/:courseId/modules/:moduleId', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const { courseId, moduleId } = req.params;
        const { title, description, is_published } = req.body;

        // Check ownership
        if (req.user.role !== 'admin') {
            const ownerCheck = await db.query(
                `SELECT 1 FROM enrollments 
                 WHERE user_id = $1 AND course_id = $2 AND role_in_course = 'instructor'`,
                [req.user.id, courseId]
            );
            if (ownerCheck.rows.length === 0) {
                return res.status(403).json({ error: 'Forbidden' });
            }
        }

        // Build update query dynamically
        const updates = [];
        const values = [];
        let idx = 1;

        if (title !== undefined) {
            updates.push(`title = $${idx++}`);
            values.push(title);
        }
        if (description !== undefined) {
            updates.push(`description = $${idx++}`);
            values.push(description);
        }
        if (is_published !== undefined) {
            updates.push(`is_published = $${idx++}`);
            values.push(is_published);
        }
        updates.push(`updated_at = NOW()`);

        if (updates.length === 1) {
            return res.status(400).json({ error: 'No fields to update' });
        }

        values.push(moduleId, courseId);
        const result = await db.query(
            `UPDATE course_modules SET ${updates.join(', ')} 
             WHERE id = $${idx++} AND course_id = $${idx}
             RETURNING *`,
            values
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Module not found' });
        }

        res.json({ ok: true, module: result.rows[0] });
    } catch (err) {
        console.error('Update module error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * DELETE /api/courses/:courseId/modules/:moduleId
 * Delete a module (materials are unlinked, not deleted)
 */
router.delete('/:courseId/modules/:moduleId', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    try {
        const { courseId, moduleId } = req.params;

        // Check ownership
        if (req.user.role !== 'admin') {
            const ownerCheck = await db.query(
                `SELECT 1 FROM enrollments 
                 WHERE user_id = $1 AND course_id = $2 AND role_in_course = 'instructor'`,
                [req.user.id, courseId]
            );
            if (ownerCheck.rows.length === 0) {
                return res.status(403).json({ error: 'Forbidden' });
            }
        }

        // Delete (materials will have module_id set to NULL due to ON DELETE SET NULL)
        const result = await db.query(
            'DELETE FROM course_modules WHERE id = $1 AND course_id = $2 RETURNING id',
            [moduleId, courseId]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Module not found' });
        }

        res.json({ ok: true, deleted: moduleId });
    } catch (err) {
        console.error('Delete module error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * PUT /api/courses/:courseId/modules/reorder
 * Reorder modules via drag-and-drop
 * Body: { orderedModuleIds: [uuid, uuid, ...] }
 */
router.put('/:courseId/modules/reorder', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    const { pool } = db;
    const client = await pool.connect();

    try {
        const { courseId } = req.params;
        const { orderedModuleIds } = req.body;

        if (!Array.isArray(orderedModuleIds)) {
            return res.status(400).json({ error: 'orderedModuleIds must be an array' });
        }

        // Check ownership
        if (req.user.role !== 'admin') {
            const ownerCheck = await client.query(
                `SELECT 1 FROM enrollments 
                 WHERE user_id = $1 AND course_id = $2 AND role_in_course = 'instructor'`,
                [req.user.id, courseId]
            );
            if (ownerCheck.rows.length === 0) {
                client.release();
                return res.status(403).json({ error: 'Forbidden: Not course instructor' });
            }
        }

        await client.query('BEGIN');

        // Get current module IDs for this course
        const currentResult = await client.query(
            'SELECT id FROM course_modules WHERE course_id = $1',
            [courseId]
        );
        const currentIds = currentResult.rows.map(r => r.id);

        // Validate: must contain exactly the same IDs
        const orderedSet = new Set(orderedModuleIds);
        const currentSet = new Set(currentIds);

        if (orderedModuleIds.length !== currentIds.length) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(400).json({
                error: 'orderedModuleIds must contain exactly all module IDs for this course',
                expected: currentIds.length,
                received: orderedModuleIds.length
            });
        }

        // Check for duplicates
        if (orderedSet.size !== orderedModuleIds.length) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(400).json({ error: 'Duplicate module IDs found' });
        }

        // Check all IDs are valid
        for (const id of orderedModuleIds) {
            if (!currentSet.has(id)) {
                await client.query('ROLLBACK');
                client.release();
                return res.status(400).json({ error: `Invalid module ID: ${id}` });
            }
        }

        // Bulk update using CASE WHEN for performance
        if (orderedModuleIds.length > 0) {
            let caseClause = 'CASE id';
            const values = [courseId];
            let idx = 2;

            orderedModuleIds.forEach((id, position) => {
                caseClause += ` WHEN $${idx}::uuid THEN ${position}`;
                values.push(id);
                idx++;
            });
            caseClause += ' END';

            await client.query(
                `UPDATE course_modules 
                 SET position = ${caseClause}, updated_at = NOW()
                 WHERE course_id = $1`,
                values
            );
        }

        await client.query('COMMIT');
        client.release();

        res.json({ ok: true, reordered: orderedModuleIds.length });
    } catch (err) {
        await client.query('ROLLBACK');
        client.release();
        console.error('Reorder modules error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

/**
 * PUT /api/modules/:moduleId/materials/reorder
 * Reorder materials within a module
 * Body: { orderedMaterialIds: [uuid, uuid, ...] }
 */
router.put('/modules/:moduleId/materials/reorder', requireAuth, requireRole(['admin', 'instructor']), async (req, res) => {
    const { pool } = db;
    const client = await pool.connect();

    try {
        const { moduleId } = req.params;
        const { orderedMaterialIds } = req.body;

        if (!Array.isArray(orderedMaterialIds)) {
            return res.status(400).json({ error: 'orderedMaterialIds must be an array' });
        }

        await client.query('BEGIN');

        // Get module and verify ownership
        const moduleResult = await client.query(
            'SELECT course_id FROM course_modules WHERE id = $1',
            [moduleId]
        );

        if (moduleResult.rows.length === 0) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(404).json({ error: 'Module not found' });
        }

        const courseId = moduleResult.rows[0].course_id;

        if (req.user.role !== 'admin') {
            const ownerCheck = await client.query(
                `SELECT 1 FROM enrollments 
                 WHERE user_id = $1 AND course_id = $2 AND role_in_course = 'instructor'`,
                [req.user.id, courseId]
            );
            if (ownerCheck.rows.length === 0) {
                await client.query('ROLLBACK');
                client.release();
                return res.status(403).json({ error: 'Forbidden' });
            }
        }

        // Get current material IDs for this module
        const currentResult = await client.query(
            'SELECT id FROM materials WHERE module_id = $1',
            [moduleId]
        );
        const currentIds = currentResult.rows.map(r => r.id);

        // Validate
        if (orderedMaterialIds.length !== currentIds.length) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(400).json({ error: 'Material count mismatch' });
        }

        const orderedSet = new Set(orderedMaterialIds);
        const currentSet = new Set(currentIds);

        if (orderedSet.size !== orderedMaterialIds.length) {
            await client.query('ROLLBACK');
            client.release();
            return res.status(400).json({ error: 'Duplicate material IDs' });
        }

        for (const id of orderedMaterialIds) {
            if (!currentSet.has(id)) {
                await client.query('ROLLBACK');
                client.release();
                return res.status(400).json({ error: `Invalid material ID: ${id}` });
            }
        }

        // Bulk update
        if (orderedMaterialIds.length > 0) {
            let caseClause = 'CASE id';
            const values = [moduleId];
            let idx = 2;

            orderedMaterialIds.forEach((id, position) => {
                caseClause += ` WHEN $${idx}::uuid THEN ${position}`;
                values.push(id);
                idx++;
            });
            caseClause += ' END';

            await client.query(
                `UPDATE materials SET position = ${caseClause} WHERE module_id = $1`,
                values
            );
        }

        await client.query('COMMIT');
        client.release();

        res.json({ ok: true, reordered: orderedMaterialIds.length });
    } catch (err) {
        await client.query('ROLLBACK');
        client.release();
        console.error('Reorder materials error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;
