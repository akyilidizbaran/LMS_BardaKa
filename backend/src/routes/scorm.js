/**
 * SCORM (Sharable Content Object Reference Model) Routes
 * Supports SCORM 1.2 and 2004 content packages
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logAuditEvent } = require('../services/auditLogService');
const { v4: uuidv4 } = require('uuid');
const multer = require('multer');
const path = require('path');
const fs = require('fs').promises;
const AdmZip = require('adm-zip');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 100 * 1024 * 1024 } // 100MB max
});

// SCORM content storage path
const SCORM_STORAGE = process.env.SCORM_STORAGE_PATH || path.join(__dirname, '../../uploads/scorm');

/**
 * Parse imsmanifest.xml to extract SCORM metadata
 */
function parseManifest(xmlContent) {
    const metadata = {
        title: 'Untitled SCORM Package',
        version: 'unknown',
        launchUrl: '',
        organizations: [],
        resources: []
    };

    // Detect SCORM version
    if (xmlContent.includes('adlcp:scormType')) {
        metadata.version = xmlContent.includes('2004') ? 'SCORM 2004' : 'SCORM 1.2';
    } else if (xmlContent.includes('adlcp:scormtype')) {
        metadata.version = 'SCORM 1.2';
    }

    // Extract title
    const titleMatch = xmlContent.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (titleMatch) {
        metadata.title = titleMatch[1].trim();
    }

    // Extract organizations
    const orgMatch = xmlContent.match(/<organizations[^>]*>([\s\S]*?)<\/organizations>/i);
    if (orgMatch) {
        const itemRegex = /<item[^>]*identifier="([^"]+)"[^>]*identifierref="([^"]*)"[^>]*>/gi;
        let match;
        while ((match = itemRegex.exec(orgMatch[1])) !== null) {
            metadata.organizations.push({
                identifier: match[1],
                identifierref: match[2]
            });
        }
    }

    // Extract resources and find launch URL
    const resourceRegex = /<resource[^>]*identifier="([^"]+)"[^>]*href="([^"]*)"[^>]*type="([^"]*)"[^>]*>/gi;
    let match;
    while ((match = resourceRegex.exec(xmlContent)) !== null) {
        const resource = {
            identifier: match[1],
            href: match[2],
            type: match[3]
        };
        metadata.resources.push(resource);

        // Find the SCO launch URL
        if (resource.type.includes('sco') && !metadata.launchUrl) {
            metadata.launchUrl = resource.href;
        }
    }

    // Fallback: find first resource with href
    if (!metadata.launchUrl && metadata.resources.length > 0) {
        metadata.launchUrl = metadata.resources[0].href;
    }

    return metadata;
}

// ==================== ROUTES ====================

/**
 * POST /api/scorm/upload - Upload SCORM package
 */
router.post('/upload', requireAuth, requireRole(['admin', 'instructor']), upload.single('package'), async (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'SCORM paketi gerekli' });
    }

    try {
        const packageId = uuidv4();
        const packageDir = path.join(SCORM_STORAGE, packageId);

        // Create directory
        await fs.mkdir(packageDir, { recursive: true });

        // Extract ZIP
        const zip = new AdmZip(req.file.buffer);
        zip.extractAllTo(packageDir, true);

        // Find and parse manifest
        const manifestPath = path.join(packageDir, 'imsmanifest.xml');
        let manifestContent;
        try {
            manifestContent = await fs.readFile(manifestPath, 'utf8');
        } catch (e) {
            // Try to find manifest in subdirectory
            const files = await fs.readdir(packageDir);
            for (const file of files) {
                const subPath = path.join(packageDir, file, 'imsmanifest.xml');
                try {
                    manifestContent = await fs.readFile(subPath, 'utf8');
                    break;
                } catch (e2) { /* continue */ }
            }
        }

        if (!manifestContent) {
            await fs.rm(packageDir, { recursive: true, force: true });
            return res.status(400).json({ error: 'imsmanifest.xml bulunamadı - geçerli bir SCORM paketi değil' });
        }

        const metadata = parseManifest(manifestContent);

        // Save to database
        await db.query(
            `INSERT INTO scorm_packages (id, title, version, launch_url, manifest, uploaded_by, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
            [packageId, metadata.title, metadata.version, metadata.launchUrl, JSON.stringify(metadata), req.user.id]
        );

        await logAuditEvent({
            actionType: 'SCORM_UPLOAD',
            entityType: 'SCORM_PACKAGE',
            entityId: packageId,
            req,
            meta: { title: metadata.title, version: metadata.version }
        });

        console.log(`[SCORM] Package uploaded: ${metadata.title} (${metadata.version})`);

        res.json({
            ok: true,
            packageId,
            title: metadata.title,
            version: metadata.version,
            launchUrl: `/api/scorm/content/${packageId}/${metadata.launchUrl}`
        });

    } catch (err) {
        console.error('[SCORM Upload Error]', err);
        res.status(500).json({ error: 'Sunucu hatası: ' + err.message });
    }
});

/**
 * GET /api/scorm/packages - List all SCORM packages
 */
router.get('/packages', requireAuth, async (req, res) => {
    try {
        const result = await db.query(
            `SELECT id, title, version, launch_url, created_at 
             FROM scorm_packages 
             ORDER BY created_at DESC`
        );
        res.json(result.rows);
    } catch (err) {
        console.error('[SCORM List Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * GET /api/scorm/content/:packageId/* - Serve SCORM content files
 */
// Route: /content/:packageId/:filePath
router.get(/^\/content\/([^\/]+)\/(.*)$/, requireAuth, async (req, res) => {
    try {
        const packageId = req.params[0];
        const filePath = req.params[1] || 'index.html';

        // Verify package exists
        const result = await db.query('SELECT id FROM scorm_packages WHERE id = $1', [packageId]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'Paket bulunamadı' });
        }

        const fullPath = path.join(SCORM_STORAGE, packageId, filePath);

        // Security: ensure path is within package directory
        const normalizedPath = path.normalize(fullPath);
        if (!normalizedPath.startsWith(path.join(SCORM_STORAGE, packageId))) {
            return res.status(403).json({ error: 'Geçersiz dosya yolu' });
        }

        res.sendFile(normalizedPath);
    } catch (err) {
        console.error('[SCORM Content Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * POST /api/scorm/runtime/:packageId - SCORM Runtime API (CMI data)
 */
router.post('/runtime/:packageId', requireAuth, async (req, res) => {
    const { command, parameter, value } = req.body;
    const packageId = req.params.packageId;
    const userId = req.user.id;

    try {
        // Get or create attempt
        let attempt = await db.query(
            `SELECT id, cmi_data FROM scorm_attempts 
             WHERE package_id = $1 AND user_id = $2 AND completed_at IS NULL
             ORDER BY created_at DESC LIMIT 1`,
            [packageId, userId]
        );

        let attemptId, cmiData;
        if (attempt.rows.length === 0) {
            // Create new attempt
            attemptId = uuidv4();
            cmiData = {};
            await db.query(
                `INSERT INTO scorm_attempts (id, package_id, user_id, cmi_data, created_at)
                 VALUES ($1, $2, $3, $4, NOW())`,
                [attemptId, packageId, userId, JSON.stringify(cmiData)]
            );
        } else {
            attemptId = attempt.rows[0].id;
            cmiData = attempt.rows[0].cmi_data || {};
        }

        let result = '';

        switch (command) {
            case 'LMSInitialize':
            case 'Initialize':
                result = 'true';
                break;

            case 'LMSGetValue':
            case 'GetValue':
                result = getNestedValue(cmiData, parameter) || '';
                break;

            case 'LMSSetValue':
            case 'SetValue':
                setNestedValue(cmiData, parameter, value);
                await db.query(
                    'UPDATE scorm_attempts SET cmi_data = $1 WHERE id = $2',
                    [JSON.stringify(cmiData), attemptId]
                );
                result = 'true';
                break;

            case 'LMSCommit':
            case 'Commit':
                await db.query(
                    'UPDATE scorm_attempts SET cmi_data = $1, updated_at = NOW() WHERE id = $2',
                    [JSON.stringify(cmiData), attemptId]
                );
                result = 'true';
                break;

            case 'LMSFinish':
            case 'Terminate':
                await db.query(
                    'UPDATE scorm_attempts SET cmi_data = $1, completed_at = NOW() WHERE id = $2',
                    [JSON.stringify(cmiData), attemptId]
                );
                result = 'true';
                break;

            case 'LMSGetLastError':
            case 'GetLastError':
                result = '0'; // No error
                break;

            case 'LMSGetErrorString':
            case 'GetErrorString':
                result = 'No Error';
                break;

            case 'LMSGetDiagnostic':
            case 'GetDiagnostic':
                result = 'No diagnostic information';
                break;

            default:
                result = '';
        }

        res.json({ result, error: 0 });

    } catch (err) {
        console.error('[SCORM Runtime Error]', err);
        res.status(500).json({ result: '', error: 101, errorString: err.message });
    }
});

/**
 * GET /api/scorm/progress/:packageId - Get user's progress for a package
 */
router.get('/progress/:packageId', requireAuth, async (req, res) => {
    try {
        const result = await db.query(
            `SELECT id, cmi_data, created_at, completed_at 
             FROM scorm_attempts 
             WHERE package_id = $1 AND user_id = $2
             ORDER BY created_at DESC`,
            [req.params.packageId, req.user.id]
        );

        if (result.rows.length === 0) {
            return res.json({ started: false, attempts: [] });
        }

        const attempts = result.rows.map(a => ({
            id: a.id,
            startedAt: a.created_at,
            completedAt: a.completed_at,
            lessonStatus: a.cmi_data?.['cmi.core.lesson_status'] || a.cmi_data?.['cmi.completion_status'] || 'not attempted',
            score: a.cmi_data?.['cmi.core.score.raw'] || a.cmi_data?.['cmi.score.raw'] || null,
            totalTime: a.cmi_data?.['cmi.core.total_time'] || a.cmi_data?.['cmi.total_time'] || null
        }));

        res.json({
            started: true,
            attempts,
            latestAttempt: attempts[0]
        });
    } catch (err) {
        console.error('[SCORM Progress Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

/**
 * DELETE /api/scorm/:packageId - Delete SCORM package
 */
router.delete('/:packageId', requireAuth, requireRole(['admin']), async (req, res) => {
    try {
        const packageId = req.params.packageId;

        // Delete from filesystem
        const packageDir = path.join(SCORM_STORAGE, packageId);
        await fs.rm(packageDir, { recursive: true, force: true }).catch(() => { });

        // Delete from database
        await db.query('DELETE FROM scorm_attempts WHERE package_id = $1', [packageId]);
        await db.query('DELETE FROM scorm_packages WHERE id = $1', [packageId]);

        await logAuditEvent({
            actionType: 'SCORM_DELETE',
            entityType: 'SCORM_PACKAGE',
            entityId: packageId,
            req
        });

        res.json({ ok: true, message: 'Paket silindi' });
    } catch (err) {
        console.error('[SCORM Delete Error]', err);
        res.status(500).json({ error: 'Sunucu hatası' });
    }
});

// Helper functions for nested CMI data access
function getNestedValue(obj, path) {
    return path.split('.').reduce((o, k) => (o || {})[k], obj);
}

function setNestedValue(obj, path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    const target = keys.reduce((o, k) => o[k] = o[k] || {}, obj);
    target[last] = value;
}

module.exports = router;
