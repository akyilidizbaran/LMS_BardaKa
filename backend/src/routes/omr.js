/**
 * OMR API Routes
 * Optical Mark Recognition endpoints for bubble sheet processing
 */

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const minio = require('../integrations/minio');
const { runWorker, checkWorkerAvailable } = require('../../omr/runWorker');

// Constants
const MAX_FILE_SIZE_MB = 20;
const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/jpg'];
const ALLOWED_PDF_TYPE = 'application/pdf';

// Helper: Check if user can access job
const canAccessJob = (job, user) => {
    if (user.role === 'admin') return true;
    return job.user_id === user.id;
};

// Helper: Validate object key prefix for security
const validateObjectKeyPrefix = (objectKey, userId) => {
    const expectedPrefix = `omr/uploads/${userId}/`;
    return objectKey.startsWith(expectedPrefix);
};

// ============================================================================
// POST /api/omr/upload/presign
// Get presigned URL for file upload
// ============================================================================
router.post('/upload/presign', requireAuth, async (req, res) => {
    try {
        const { filename, mime, source, inputType } = req.body;

        // Validate required fields
        if (!filename || !mime || !source || !inputType) {
            return res.status(400).json({
                error: 'Missing required fields: filename, mime, source, inputType'
            });
        }

        // Validate source
        if (!['web', 'mobile'].includes(source)) {
            return res.status(400).json({ error: 'Invalid source. Must be "web" or "mobile"' });
        }

        // Validate inputType
        if (!['image', 'pdf'].includes(inputType)) {
            return res.status(400).json({ error: 'Invalid inputType. Must be "image" or "pdf"' });
        }

        // Validate mime type
        if (inputType === 'image' && !ALLOWED_IMAGE_TYPES.includes(mime)) {
            return res.status(400).json({
                error: `Invalid image type. Allowed: ${ALLOWED_IMAGE_TYPES.join(', ')}`
            });
        }
        if (inputType === 'pdf' && mime !== ALLOWED_PDF_TYPE) {
            return res.status(400).json({ error: 'Invalid PDF type. Must be application/pdf' });
        }

        // Generate object key with user isolation
        const jobId = uuidv4();
        const ext = inputType === 'pdf' ? '.pdf' : filename.split('.').pop() || 'jpg';
        const objectKey = `omr/uploads/${req.user.id}/${jobId}/input.${ext}`;

        // Get presigned URL (1 hour expiry)
        const uploadUrl = await minio.getPresignedUploadUrl(objectKey, mime, 3600);

        res.json({
            uploadUrl,
            objectKey,
            jobId,
            expiresAt: new Date(Date.now() + 3600 * 1000).toISOString()
        });

    } catch (err) {
        console.error('OMR Presign Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// ============================================================================
// POST /api/omr/jobs
// Create a new OMR job
// ============================================================================
router.post('/jobs', requireAuth, async (req, res) => {
    try {
        const { objectKey, inputType, templateKey, source, expectedQuestionCount } = req.body;

        // Validate required fields
        if (!objectKey || !inputType) {
            return res.status(400).json({
                error: 'Missing required fields: objectKey, inputType'
            });
        }

        // Validate object key prefix for security
        if (!validateObjectKeyPrefix(objectKey, req.user.id)) {
            return res.status(403).json({
                error: 'Invalid object key. Must match your user path.'
            });
        }

        // Validate inputType
        if (!['image', 'pdf'].includes(inputType)) {
            return res.status(400).json({ error: 'Invalid inputType' });
        }

        // Validate expectedQuestionCount if provided
        let expectedCount = null;
        if (expectedQuestionCount !== undefined && expectedQuestionCount !== null) {
            expectedCount = parseInt(expectedQuestionCount, 10);
            if (isNaN(expectedCount) || expectedCount < 1 || expectedCount > 200) {
                return res.status(400).json({
                    error: 'expectedQuestionCount must be between 1 and 200'
                });
            }
        }

        // Get template
        let templateId = null;
        let template = null;
        const tKey = templateKey || 'default_v1';

        const templateRes = await db.query(
            'SELECT id, key, config FROM omr_templates WHERE key = $1',
            [tKey]
        );

        if (templateRes.rows.length === 0) {
            return res.status(400).json({ error: `Template not found: ${tKey}` });
        }

        template = templateRes.rows[0];
        templateId = template.id;

        // Check if expected_question_count column exists (backward compatibility)
        if (global.hasExpectedCountCol === undefined) {
            try {
                const colRes = await db.query(`
                    SELECT column_name 
                    FROM information_schema.columns 
                    WHERE table_name='omr_jobs' AND column_name='expected_question_count'
                `);
                global.hasExpectedCountCol = colRes.rows.length > 0;
            } catch (ignore) {
                global.hasExpectedCountCol = false;
            }
        }

        // Create job with expectedQuestionCount (if column exists)
        const jobId = uuidv4();

        if (global.hasExpectedCountCol) {
            await db.query(`
                INSERT INTO omr_jobs (id, user_id, template_id, source, input_type, object_key, status, expected_question_count)
                VALUES ($1, $2, $3, $4, $5, $6, 'uploaded', $7)
            `, [jobId, req.user.id, templateId, source || 'web', inputType, objectKey, expectedCount]);
        } else {
            await db.query(`
                INSERT INTO omr_jobs (id, user_id, template_id, source, input_type, object_key, status)
                VALUES ($1, $2, $3, $4, $5, $6, 'uploaded')
            `, [jobId, req.user.id, templateId, source || 'web', inputType, objectKey]);
        }

        // Fire-and-forget: trigger processing in background
        setImmediate(async () => {
            try {
                await processJob(jobId, template, expectedCount);
            } catch (e) {
                console.error(`Background processing failed for job ${jobId}:`, e.message);
            }
        });

        res.json({ jobId, status: 'uploaded', expectedQuestionCount: expectedCount });

    } catch (err) {
        console.error('OMR Create Job Error:', err);
        console.error('Error details:', err.message, err.stack); // Added detailed logging
        res.status(500).json({ error: 'Server Error: ' + err.message });
    }
});

// ============================================================================
// POST /api/omr/jobs/:id/process
// Trigger processing for a job (idempotent)
// ============================================================================
router.post('/jobs/:id/process', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;

        // Get job
        const jobRes = await db.query(
            'SELECT * FROM omr_jobs WHERE id = $1',
            [id]
        );

        if (jobRes.rows.length === 0) {
            return res.status(404).json({ error: 'Job not found' });
        }

        const job = jobRes.rows[0];

        // Check access
        if (!canAccessJob(job, req.user)) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        // Idempotent: if already processing/ready/confirmed, return current status
        if (['processing', 'ready', 'confirmed'].includes(job.status)) {
            return res.json({ jobId: id, status: job.status });
        }

        // If failed, allow re-processing
        if (job.status === 'failed') {
            // Reset for retry
            await db.query(
                'UPDATE omr_jobs SET status = $1, error = NULL, updated_at = now() WHERE id = $2',
                ['uploaded', id]
            );
        }

        // Get template
        const templateRes = await db.query(
            'SELECT id, key, config FROM omr_templates WHERE id = $1',
            [job.template_id]
        );

        if (templateRes.rows.length === 0) {
            return res.status(400).json({ error: 'Template not found' });
        }

        const template = templateRes.rows[0];

        // Fire-and-forget processing
        setImmediate(async () => {
            try {
                await processJob(id, template);
            } catch (e) {
                console.error(`Background processing failed for job ${id}:`, e.message);
            }
        });

        res.json({ jobId: id, status: 'processing' });

    } catch (err) {
        console.error('OMR Process Job Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// ============================================================================
// GET /api/omr/jobs
// List user's jobs
// ============================================================================
router.get('/jobs', requireAuth, async (req, res) => {
    try {
        const result = await db.query(
            'SELECT id, status, input_type, source, created_at FROM omr_jobs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50',
            [req.user.id]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('OMR List Jobs Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// ============================================================================
// GET /api/omr/jobs/:id
// Get job status and results
// ============================================================================
router.get('/jobs/:id', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;

        const jobRes = await db.query(
            'SELECT * FROM omr_jobs WHERE id = $1',
            [id]
        );

        if (jobRes.rows.length === 0) {
            return res.status(404).json({ error: 'Job not found' });
        }

        const job = jobRes.rows[0];

        // Check access
        if (!canAccessJob(job, req.user)) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        // Build response
        const response = {
            id: job.id,
            status: job.status,
            inputType: job.input_type,
            source: job.source,
            createdAt: job.created_at,
            updatedAt: job.updated_at
        };

        if (job.result_json) {
            response.resultJson = job.result_json;
        }

        if (job.confirmed_json) {
            response.confirmedJson = job.confirmed_json;
        }

        if (job.error) {
            response.error = job.error;
        }

        // Generate preview URL if available
        if (job.preview_object_key) {
            try {
                response.previewUrl = await minio.getPresignedDownloadUrl(
                    job.preview_object_key,
                    3600 // 1 hour
                );
            } catch (e) {
                console.warn('Preview URL generation failed:', e.message);
            }
        }

        res.json(response);

    } catch (err) {
        console.error('OMR Get Job Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// ============================================================================
// POST /api/omr/jobs/:id/confirm
// Confirm/edit answers
// ============================================================================
router.post('/jobs/:id/confirm', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const { confirmed } = req.body;

        if (!confirmed || typeof confirmed !== 'object') {
            return res.status(400).json({ error: 'Missing confirmed object' });
        }

        const jobRes = await db.query(
            'SELECT * FROM omr_jobs WHERE id = $1',
            [id]
        );

        if (jobRes.rows.length === 0) {
            return res.status(404).json({ error: 'Job not found' });
        }

        const job = jobRes.rows[0];

        // Check access
        if (!canAccessJob(job, req.user)) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        // Only allow confirmation if ready
        if (job.status !== 'ready') {
            return res.status(400).json({
                error: `Cannot confirm job with status: ${job.status}. Must be "ready".`
            });
        }

        // Save confirmed answers
        await db.query(`
            UPDATE omr_jobs 
            SET confirmed_json = $1, status = 'confirmed', updated_at = now()
            WHERE id = $2
        `, [JSON.stringify(confirmed), id]);

        res.json({ ok: true, status: 'confirmed' });

    } catch (err) {
        console.error('OMR Confirm Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// ============================================================================
// GET /api/omr/jobs/:id/export
// Export answers as JSON
// ============================================================================
router.get('/jobs/:id/export', requireAuth, async (req, res) => {
    try {
        const { id } = req.params;

        const jobRes = await db.query(
            'SELECT * FROM omr_jobs WHERE id = $1',
            [id]
        );

        if (jobRes.rows.length === 0) {
            return res.status(404).json({ error: 'Job not found' });
        }

        const job = jobRes.rows[0];

        // Check access
        if (!canAccessJob(job, req.user)) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        // Prefer confirmed, fallback to result
        const exportData = job.confirmed_json || job.result_json;

        if (!exportData) {
            return res.status(400).json({ error: 'No results available to export' });
        }

        // Add export metadata
        const response = {
            jobId: job.id,
            exportedAt: new Date().toISOString(),
            source: job.confirmed_json ? 'confirmed' : 'auto',
            ...exportData
        };

        res.json(response);

    } catch (err) {
        console.error('OMR Export Error:', err);
        res.status(500).json({ error: 'Server Error' });
    }
});

// ============================================================================
// GET /api/omr/templates
// List available templates
// ============================================================================
router.get('/templates', requireAuth, async (req, res) => {
    try {
        const result = await db.query(
            'SELECT id, key, name, created_at FROM omr_templates ORDER BY name'
        );
        res.json(result.rows);
    } catch (err) {
        console.error('OMR Templates Error:', err);
        res.status(500).json({ error: err.message });
    }
});

// ============================================================================
// GET /api/omr/status
// Check OMR system status (worker availability)
// ============================================================================
router.get('/status', requireAuth, async (req, res) => {
    try {
        const workerStatus = await checkWorkerAvailable();
        res.json({
            workerAvailable: workerStatus.available,
            error: workerStatus.error || null
        });
    } catch (err) {
        res.json({
            workerAvailable: false,
            error: err.message
        });
    }
});

// ============================================================================
// Internal: Process job (runs in background)
// ============================================================================
async function processJob(jobId, template, expectedQuestionCount = null) {
    // Acquire lock: check current status and set to processing atomically
    const lockResult = await db.query(`
        UPDATE omr_jobs 
        SET status = 'processing', processing_started_at = now(), updated_at = now()
        WHERE id = $1 AND status IN ('uploaded', 'failed')
        RETURNING id
    `, [jobId]);

    if (lockResult.rows.length === 0) {
        // Already processing or done
        console.log(`Job ${jobId} already processing or complete, skipping`);
        return;
    }

    try {
        // Get job details
        const jobRes = await db.query('SELECT * FROM omr_jobs WHERE id = $1', [jobId]);
        const job = jobRes.rows[0];

        // Check worker availability
        const workerStatus = await checkWorkerAvailable();
        if (!workerStatus.available) {
            throw new Error(`Python worker not available: ${workerStatus.error}. See docs/OMR.md for setup.`);
        }

        // Run worker with expectedQuestionCount
        const { resultJson, previewObjectKey } = await runWorker(
            job.object_key,
            template,
            jobId,
            expectedQuestionCount || job.expected_question_count
        );

        // Update job with results
        await db.query(`
            UPDATE omr_jobs 
            SET status = 'ready', 
                result_json = $1, 
                preview_object_key = $2,
                updated_at = now()
            WHERE id = $3
        `, [JSON.stringify(resultJson), previewObjectKey, jobId]);

        console.log(`Job ${jobId} completed successfully`);

    } catch (err) {
        console.error(`Job ${jobId} failed:`, err.message);

        // Mark as failed
        await db.query(`
            UPDATE omr_jobs 
            SET status = 'failed', error = $1, updated_at = now()
            WHERE id = $2
        `, [err.message, jobId]);
    }
}

module.exports = router;
