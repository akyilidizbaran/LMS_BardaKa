const express = require('express');
const router = express.Router();
const { z } = require('zod');
const pool = require('../db');
const { requireAuth } = require('../middleware/auth');
const { v4: uuidv4 } = require('uuid');
const minio = require('../integrations/minio');

// Schema
const createMaterialSchema = z.object({
    title: z.string().min(1),
    kind: z.enum(['link', 'file', 'url', 'scorm', 'h5p']).optional().default('link'),
    url: z.string().optional().or(z.literal('')),
    file_key: z.string().optional(),
});

// Helper to get course by code
const getCourseByCode = async (code) => {
    const res = await pool.query('SELECT * FROM courses WHERE code = $1', [code.toUpperCase()]);
    return res.rows[0];
};

// Upload URL for material files (SCORM/H5P ZIP or others)
router.post('/upload-url', requireAuth, async (req, res) => {
    try {
        const { courseId, fileName, mimeType } = req.body || {};
        if (!courseId || !fileName) {
            return res.status(400).json({ error: 'courseId and fileName required' });
        }
        // RBAC: instructor/admin only
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, courseId]
            );
            if (enroll.rows.length === 0 || enroll.rows[0].role_in_course !== 'instructor') {
                return res.status(403).json({ error: 'Must be instructor to upload materials' });
            }
        }

        const safeName = fileName.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const objectKey = `materials/${courseId}/${uuidv4()}-${safeName}`;
        const uploadUrl = await minio.getPresignedUploadUrl(objectKey, mimeType || 'application/octet-stream');
        res.json({ uploadUrl, key: objectKey });
    } catch (err) {
        console.error('[Materials Upload URL Error]', err);
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// ============================================
// ROOT ROUTES (MUST BE FIRST - before :code patterns)
// ============================================

// GET /api/materials?courseId=xxx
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

        const materials = await pool.query(
            'SELECT * FROM materials WHERE course_id = $1 ORDER BY created_at DESC',
            [courseId]
        );
        res.json(materials.rows);
    } catch (err) {
        console.error('[Materials List Root Error]', err);
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// POST /api/materials (body: { courseId, title, kind, url })
router.post('/', requireAuth, async (req, res) => {
    try {
        console.log('[Materials Create Root] payload:', req.body);
        const { courseId, title, kind, url, file_key } = req.body;

        if (!courseId) return res.status(400).json({ error: 'courseId required in body' });
        if (!title) return res.status(400).json({ error: 'title required' });

        // Get course by ID
        const courseRes = await pool.query('SELECT * FROM courses WHERE id = $1', [courseId]);
        const course = courseRes.rows[0];
        if (!course) return res.status(404).json({ error: 'Course not found' });

        // RBAC: admin or enrolled instructor
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, course.id]
            );
            if (enroll.rows.length === 0 || enroll.rows[0].role_in_course !== 'instructor') {
                return res.status(403).json({ error: 'Must be instructor to add materials' });
            }
        }

        const id = uuidv4();
        const newMaterial = await pool.query(
            `INSERT INTO materials (id, course_id, title, kind, url, file_key, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
            [id, course.id, title, kind || 'link', url || null, file_key || null, req.user.id]
        );

        res.status(201).json(newMaterial.rows[0]);
    } catch (err) {
        console.error('[Materials Create Root Error]', err);
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// ============================================
// PARAMETERIZED ROUTES (with :code)
// ============================================

// GET /api/materials/course/:code
router.get('/course/:code', requireAuth, async (req, res) => {
    try {
        const { code } = req.params;
        const course = await getCourseByCode(code);
        if (!course) return res.status(404).json({ error: 'Course not found' });

        // RBAC: Check enrollment
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT * FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, course.id]
            );
            if (enroll.rows.length === 0) {
                return res.status(403).json({ error: 'Not enrolled in this course' });
            }
        }

        const materials = await pool.query(
            'SELECT * FROM materials WHERE course_id = $1 ORDER BY created_at DESC',
            [course.id]
        );
        res.json(materials.rows);
    } catch (err) {
        console.error('[Materials List Error]', err);
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// POST /api/materials/course/:code
router.post('/course/:code', requireAuth, async (req, res) => {
    try {
        console.log('[Materials Create] payload:', req.body);
        const { code } = req.params;
        const { title, kind, url, file_key } = createMaterialSchema.parse(req.body);

        const course = await getCourseByCode(code);
        if (!course) return res.status(404).json({ error: 'Course not found' });

        // RBAC
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT role_in_course FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, course.id]
            );
            if (enroll.rows.length === 0 || enroll.rows[0].role_in_course !== 'instructor') {
                return res.status(403).json({ error: 'Must be instructor to add materials' });
            }
        }

        const id = uuidv4();
        const newMaterial = await pool.query(
            `INSERT INTO materials (id, course_id, title, kind, url, file_key, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
            [id, course.id, title, kind || 'link', url || null, file_key || null, req.user.id]
        );

        res.status(201).json(newMaterial.rows[0]);
    } catch (err) {
        console.error('[Materials Create Error]', err);
        if (err instanceof z.ZodError) {
            return res.status(400).json({ error: err.errors });
        }
        res.status(500).json({ error: 'Server Error', details: err.message });
    }
});

// ============================================
// M2: PROGRESS + NOTES + DOWNLOAD ENDPOINTS
// ============================================


// GET /api/materials/with-progress?courseId=xxx (Aggregator for mobile)
router.get('/with-progress', requireAuth, async (req, res) => {
    try {
        const courseId = req.query.courseId;
        if (!courseId) return res.status(400).json({ error: 'courseId required' });

        // RBAC
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT 1 FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, courseId]
            );
            if (enroll.rows.length === 0) return res.status(403).json({ error: 'Not enrolled' });
        }

        const result = await pool.query(`
            SELECT m.*, 
                   COALESCE(p.progress_pct, 0) as progress_pct,
                   p.last_position_json,
                   p.completed_at IS NOT NULL as completed
            FROM materials m
            LEFT JOIN material_progress p ON p.material_id = m.id AND p.user_id = $1
            WHERE m.course_id = $2
            ORDER BY m.created_at DESC
        `, [req.user.id, courseId]);

        res.json(result.rows.map(r => ({
            id: r.id,
            title: r.title,
            kind: r.kind,
            url: r.url,
            fileKey: r.file_key,
            progressPct: r.progress_pct,
            lastPosition: r.last_position_json,
            completed: r.completed || false,
            createdAt: r.created_at
        })));
    } catch (err) {
        console.error('[Materials With Progress Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/materials/:id (Single material metadata)
router.get('/:id', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const result = await pool.query('SELECT * FROM materials WHERE id = $1', [id]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Material not found' });

        const material = result.rows[0];

        // RBAC
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT 1 FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, material.course_id]
            );
            if (enroll.rows.length === 0) return res.status(403).json({ error: 'Not enrolled' });
        }

        // Get progress
        const progress = await pool.query(
            'SELECT * FROM material_progress WHERE user_id = $1 AND material_id = $2',
            [req.user.id, id]
        );

        res.json({
            ...material,
            progressPct: progress.rows[0]?.progress_pct || 0,
            lastPosition: progress.rows[0]?.last_position_json || null,
            completed: progress.rows[0]?.completed_at != null
        });
    } catch (err) {
        console.error('[Material Get Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/materials/:id/download-url (Presigned URL for file materials)
router.get('/:id/download-url', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const result = await pool.query('SELECT * FROM materials WHERE id = $1', [id]);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Material not found' });

        const material = result.rows[0];
        if (!material.file_key) {
            return res.status(400).json({ error: 'Material has no file' });
        }

        // RBAC
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT 1 FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, material.course_id]
            );
            if (enroll.rows.length === 0) return res.status(403).json({ error: 'Not enrolled' });
        }

        const downloadUrl = await minio.getPresignedDownloadUrl(material.file_key);
        res.json({ downloadUrl, expiresIn: 3600 });
    } catch (err) {
        console.error('[Material Download URL Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// PATCH /api/materials/:id/progress (Update progress)
router.patch('/:id/progress', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const { progressPct, lastPosition } = req.body;

        // Validate material exists
        const matRes = await pool.query('SELECT course_id FROM materials WHERE id = $1', [id]);
        if (matRes.rows.length === 0) return res.status(404).json({ error: 'Material not found' });

        // RBAC
        if (req.user.role !== 'admin') {
            const enroll = await pool.query(
                'SELECT 1 FROM enrollments WHERE user_id = $1 AND course_id = $2',
                [req.user.id, matRes.rows[0].course_id]
            );
            if (enroll.rows.length === 0) return res.status(403).json({ error: 'Not enrolled' });
        }

        const pct = Math.min(100, Math.max(0, parseInt(progressPct) || 0));
        const completed = pct >= 100 ? new Date() : null;

        await pool.query(`
            INSERT INTO material_progress (user_id, material_id, progress_pct, last_position_json, completed_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, NOW())
            ON CONFLICT (user_id, material_id) 
            DO UPDATE SET progress_pct = $3, last_position_json = $4, completed_at = COALESCE($5, material_progress.completed_at), updated_at = NOW()
        `, [req.user.id, id, pct, lastPosition ? JSON.stringify(lastPosition) : null, completed]);

        res.json({ ok: true, progressPct: pct, completed: pct >= 100 });
    } catch (err) {
        console.error('[Material Progress Update Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// GET /api/materials/:id/notes (List user's notes)
router.get('/:id/notes', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const result = await pool.query(
            'SELECT * FROM material_notes WHERE user_id = $1 AND material_id = $2 ORDER BY created_at DESC',
            [req.user.id, id]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('[Material Notes List Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// POST /api/materials/:id/notes (Create note)
router.post('/:id/notes', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const { content, pageRef } = req.body;

        if (!content || content.trim().length === 0) {
            return res.status(400).json({ error: 'content required' });
        }

        // Validate material exists
        const matRes = await pool.query('SELECT 1 FROM materials WHERE id = $1', [id]);
        if (matRes.rows.length === 0) return res.status(404).json({ error: 'Material not found' });

        const result = await pool.query(`
            INSERT INTO material_notes (user_id, material_id, content, page_ref_json)
            VALUES ($1, $2, $3, $4) RETURNING *
        `, [req.user.id, id, content.trim(), pageRef ? JSON.stringify(pageRef) : null]);

        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('[Material Note Create Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// DELETE /api/materials/:id/notes/:noteId (Delete note)
router.delete('/:id/notes/:noteId', requireAuth, async (req, res) => {
    try {
        const { noteId } = req.params;

        // Only delete own notes
        const result = await pool.query(
            'DELETE FROM material_notes WHERE id = $1 AND user_id = $2 RETURNING id',
            [noteId, req.user.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Note not found or not yours' });
        }

        res.json({ ok: true });
    } catch (err) {
        console.error('[Material Note Delete Error]', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

module.exports = router;

