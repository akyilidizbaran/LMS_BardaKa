/**
 * OMR Worker Runner
 * Spawns Python worker and handles results
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs').promises;
const os = require('os');
const { v4: uuidv4 } = require('uuid');
const minio = require('../src/integrations/minio');

const WORKER_PATH = path.join(__dirname, 'worker.py');
const PYTHON_COMMANDS = ['python', 'python3', 'py'];

/**
 * Find available Python command
 */
async function findPython() {
    for (const cmd of PYTHON_COMMANDS) {
        try {
            await new Promise((resolve, reject) => {
                const proc = spawn(cmd, ['--version'], { shell: false });
                proc.on('close', code => code === 0 ? resolve() : reject());
                proc.on('error', reject);
            });
            return cmd;
        } catch {
            continue;
        }
    }
    return null;
}

/**
 * Download file from MinIO to local temp
 */
async function downloadFromMinio(objectKey) {
    const { GetObjectCommand } = require('@aws-sdk/client-s3');
    // Fix: If running locally (outside docker), 'minio' hostname might not resolve.
    // We check if we need to override the endpoint for backend-side operations.
    const { s3Client, bucketName } = minio;
    let s3ClientForWorker = s3Client;

    // Check if we are likely on host trying to reach minio container
    // minio.s3Client might be configured with 'http://minio:9000' from env, 
    // but on host we need 'http://localhost:9000'.
    const endpoint = process.env.MINIO_ENDPOINT || 'http://minio:9000';
    if (endpoint.includes('minio') && !process.env.KUBERNETES_SERVICE_HOST) {
        // Try localhost override for worker file operations
        const { S3Client } = require('@aws-sdk/client-s3');
        s3ClientForWorker = new S3Client({
            region: process.env.MINIO_REGION || 'us-east-1',
            endpoint: 'http://localhost:9000', // External/Host Access
            forcePathStyle: true,
            credentials: {
                accessKeyId: process.env.MINIO_ROOT_USER || process.env.MINIO_ACCESS_KEY || 'minioadmin',
                secretAccessKey: process.env.MINIO_ROOT_PASSWORD || process.env.MINIO_SECRET_KEY || 'minioadmin'
            }
        });
    }

    const command = new GetObjectCommand({
        Bucket: bucketName,
        Key: objectKey
    });

    const response = await s3ClientForWorker.send(command);
    const tempDir = path.join(os.tmpdir(), 'omr_' + uuidv4());
    await fs.mkdir(tempDir, { recursive: true });

    const ext = path.extname(objectKey) || '.bin';
    const localPath = path.join(tempDir, 'input' + ext);

    const chunks = [];
    for await (const chunk of response.Body) {
        chunks.push(chunk);
    }
    await fs.writeFile(localPath, Buffer.concat(chunks));

    return { localPath, tempDir };
}

/**
 * Upload preview to MinIO
 */
async function uploadPreview(localPath, jobId) {
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const { s3Client, bucketName } = minio;

    const objectKey = `omr/previews/${jobId}/preview.png`;
    const fileBuffer = await fs.readFile(localPath);

    // Re-use smart client logic (duplicated for safety, could be refactored)
    let s3ClientForWorker = s3Client;
    const endpoint = process.env.MINIO_ENDPOINT || 'http://minio:9000';
    if (endpoint.includes('minio') && !process.env.KUBERNETES_SERVICE_HOST) {
        const { S3Client } = require('@aws-sdk/client-s3');
        s3ClientForWorker = new S3Client({
            region: process.env.MINIO_REGION || 'us-east-1',
            endpoint: 'http://localhost:9000',
            forcePathStyle: true,
            credentials: {
                accessKeyId: process.env.MINIO_ROOT_USER || process.env.MINIO_ACCESS_KEY || 'minioadmin',
                secretAccessKey: process.env.MINIO_ROOT_PASSWORD || process.env.MINIO_SECRET_KEY || 'minioadmin'
            }
        });
    }

    const command = new PutObjectCommand({
        Bucket: bucketName,
        Key: objectKey,
        Body: fileBuffer,
        ContentType: 'image/png'
    });

    await s3ClientForWorker.send(command);
    return objectKey;
}

/**
 * Upload debug images to MinIO (when OMR_DEBUG=1)
 */
async function uploadDebugImages(debugDir, jobId) {
    if (!debugDir) return null;

    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    const { s3Client, bucketName } = minio;

    let s3ClientForWorker = s3Client;
    const endpoint = process.env.MINIO_ENDPOINT || 'http://minio:9000';
    if (endpoint.includes('minio') && !process.env.KUBERNETES_SERVICE_HOST) {
        const { S3Client } = require('@aws-sdk/client-s3');
        s3ClientForWorker = new S3Client({
            region: process.env.MINIO_REGION || 'us-east-1',
            endpoint: 'http://localhost:9000',
            forcePathStyle: true,
            credentials: {
                accessKeyId: process.env.MINIO_ROOT_USER || process.env.MINIO_ACCESS_KEY || 'minioadmin',
                secretAccessKey: process.env.MINIO_ROOT_PASSWORD || process.env.MINIO_SECRET_KEY || 'minioadmin'
            }
        });
    }

    const debugKeys = [];
    try {
        const files = await fs.readdir(debugDir);
        for (const file of files) {
            if (!file.endsWith('.png')) continue;

            const localPath = path.join(debugDir, file);
            const objectKey = `omr/debug/${jobId}/${file}`;
            const fileBuffer = await fs.readFile(localPath);

            await s3ClientForWorker.send(new PutObjectCommand({
                Bucket: bucketName,
                Key: objectKey,
                Body: fileBuffer,
                ContentType: 'image/png'
            }));

            debugKeys.push(objectKey);
        }
    } catch (e) {
        console.warn('Debug upload failed:', e.message);
    }

    return debugKeys;
}

/**
 * Cleanup temp directory
 */
async function cleanup(tempDir) {
    try {
        await fs.rm(tempDir, { recursive: true, force: true });
    } catch (e) {
        console.warn('Cleanup failed:', e.message);
    }
}

/**
 * Run OMR worker on a file
 * @param {string} objectKey - MinIO object key
 * @param {object} template - Template object with config
 * @param {string} jobId - Job ID for output paths
 * @param {number|null} expectedQuestionCount - Expected number of questions (50/100/150)
 * @returns {Promise<object>} - { resultJson, previewObjectKey } or throws
 */
async function runWorker(objectKey, template, jobId, expectedQuestionCount = null) {
    // Check Python availability
    const pythonCmd = await findPython();
    if (!pythonCmd) {
        throw new Error('Python not available. Install Python 3 and run: pip install -r backend/omr/requirements.txt');
    }

    // Download input file
    const { localPath, tempDir } = await downloadFromMinio(objectKey);

    try {
        // Prepare template JSON with expectedQuestionCount
        const templateWithCount = {
            ...template,
            expectedQuestionCount: expectedQuestionCount || null
        };
        const templateJson = JSON.stringify(templateWithCount);
        const outputDir = path.join(tempDir, 'output');
        await fs.mkdir(outputDir, { recursive: true });

        // Run Python worker
        const result = await new Promise((resolve, reject) => {
            const proc = spawn(pythonCmd, [
                WORKER_PATH,
                localPath,
                templateJson,
                outputDir
            ], {
                shell: false, // Safer for JSON args
                timeout: 120000 // 2 minute timeout
            });

            let stdout = '';
            let stderr = '';

            proc.stdout.on('data', data => { stdout += data.toString(); });
            proc.stderr.on('data', data => { stderr += data.toString(); });

            proc.on('close', code => {
                if (code !== 0) {
                    reject(new Error(`Worker failed (code ${code}): ${stderr || stdout}`));
                } else {
                    try {
                        const output = JSON.parse(stdout);
                        resolve(output);
                    } catch (e) {
                        reject(new Error(`Invalid worker output: ${stdout}`));
                    }
                }
            });

            proc.on('error', reject);
        });

        if (result.error) {
            throw new Error(result.error);
        }

        // Read result JSON
        const resultJson = JSON.parse(
            await fs.readFile(result.resultPath, 'utf-8')
        );

        // Upload preview
        let previewObjectKey = null;
        if (result.previewPath) {
            try {
                previewObjectKey = await uploadPreview(result.previewPath, jobId);
            } catch (e) {
                console.warn('Preview upload failed:', e.message);
            }
        }

        // Upload debug images if OMR_DEBUG=1
        let debugKeys = null;
        if (process.env.OMR_DEBUG === '1' && result.debugDir) {
            debugKeys = await uploadDebugImages(result.debugDir, jobId);
        }

        return {
            resultJson,
            previewObjectKey,
            debugKeys
        };

    } finally {
        await cleanup(tempDir);
    }
}

/**
 * Check if worker dependencies are available
 */
async function checkWorkerAvailable() {
    const pythonCmd = await findPython();
    if (!pythonCmd) {
        return { available: false, error: 'Python not found' };
    }

    // Check if OpenCV is available
    try {
        await new Promise((resolve, reject) => {
            // shell: false ensures args are passed correctly (Windows quoting issue fix)
            const proc = spawn(pythonCmd, ['-c', 'import cv2; print(cv2.__version__)'], { shell: false });

            let stderr = '';
            proc.stderr.on('data', data => { stderr += data.toString(); });

            proc.on('close', code => {
                if (code === 0) resolve();
                else reject(new Error(`Exit code ${code}: ${stderr}`));
            });
            proc.on('error', reject);
        });
        return { available: true };
    } catch (e) {
        console.error('checkWorkerAvailable failed:', e);
        const msg = e ? e.message : 'Unknown error';
        return { available: false, error: `OpenCV check failed using '${pythonCmd}': ${msg}. Run: pip install opencv-python numpy PyMuPDF` };
    }
}

module.exports = {
    runWorker,
    checkWorkerAvailable,
    findPython
};
