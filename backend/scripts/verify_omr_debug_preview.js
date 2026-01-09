/**
 * OMR Debug Preview Verification Script
 * 
 * Verifies OMR processing and generates debug preview.
 * 
 * Usage:
 *   node scripts/verify_omr_debug_preview.js [fixture_path]
 * 
 * Environment:
 *   OMR_FIXTURE - path to test image (optional, uses default fixture)
 *   OMR_DEBUG - set to 1 for debug output
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const FIXTURE_DIR = path.join(__dirname, '../omr/fixtures');
const DEFAULT_FIXTURE = path.join(FIXTURE_DIR, 'sample_omr.jpeg');
const TEMPLATE_FILE = path.join(__dirname, '../omr/templates/default_v1.json');

async function runWorker(inputPath, templatePath, outputDir) {
    return new Promise((resolve, reject) => {
        const workerPath = path.join(__dirname, '../omr/worker.py');

        const env = { ...process.env, OMR_DEBUG: '1' };
        const proc = spawn('python', [workerPath, inputPath, templatePath, outputDir], { env });

        let stdout = '';
        let stderr = '';

        proc.stdout.on('data', (data) => { stdout += data.toString(); });
        proc.stderr.on('data', (data) => { stderr += data.toString(); });

        proc.on('close', (code) => {
            if (code !== 0) {
                reject(new Error(`Worker exited with code ${code}: ${stderr}`));
                return;
            }
            try {
                const result = JSON.parse(stdout);
                resolve(result);
            } catch (e) {
                reject(new Error(`Failed to parse worker output: ${stdout}`));
            }
        });
    });
}

async function main() {
    console.log('=== OMR Debug Preview Verification ===\n');

    // Determine fixture path
    const fixturePath = process.argv[2] || process.env.OMR_FIXTURE || DEFAULT_FIXTURE;

    if (!fs.existsSync(fixturePath)) {
        console.error(`Fixture not found: ${fixturePath}`);
        process.exit(1);
    }

    if (!fs.existsSync(TEMPLATE_FILE)) {
        console.error(`Template not found: ${TEMPLATE_FILE}`);
        process.exit(1);
    }

    console.log(`Fixture: ${fixturePath}`);
    console.log(`Template: ${TEMPLATE_FILE}\n`);

    // Create output directory
    const outputDir = path.join(__dirname, '../omr/fixtures', `output_verify_${Date.now()}`);
    fs.mkdirSync(outputDir, { recursive: true });

    try {
        console.log('Running OMR worker...');
        const result = await runWorker(fixturePath, TEMPLATE_FILE, outputDir);

        if (!result.success) {
            console.error('Worker failed:', result.error);
            process.exit(1);
        }

        console.log('Worker completed successfully.\n');

        // Read result.json
        const resultPath = path.join(outputDir, 'result.json');
        const resultJson = JSON.parse(fs.readFileSync(resultPath, 'utf8'));

        // Validate
        const answerCount = resultJson.answers?.length || 0;
        const expectedCount = resultJson.meta?.expectedQuestionCount || 0;

        console.log('=== Results ===');
        console.log(`Total answers: ${answerCount}`);
        console.log(`Expected count: ${expectedCount}`);
        console.log(`Answered: ${resultJson.summary?.answered || 0}`);
        console.log(`Blank: ${resultJson.summary?.blank || 0}`);
        console.log(`Multi-marked: ${resultJson.summary?.multiMarked || 0}`);
        console.log(`Low confidence: ${resultJson.summary?.lowConfidence || 0}`);
        console.log(`Processing time: ${resultJson.meta?.processingMs || 0}ms`);

        // Check warnings
        if (resultJson.warnings?.length > 0) {
            console.log(`\nWarnings: ${resultJson.warnings.length}`);
            resultJson.warnings.slice(0, 5).forEach(w => console.log(`  - ${w}`));
        }

        // Preview path
        const previewPath = path.join(outputDir, 'preview.png');
        if (fs.existsSync(previewPath)) {
            console.log(`\nPreview: ${previewPath}`);
        }

        // Debug directory
        const debugDir = path.join(outputDir, 'debug');
        if (fs.existsSync(debugDir)) {
            const debugFiles = fs.readdirSync(debugDir);
            console.log(`\nDebug files (${debugFiles.length}):`);
            debugFiles.forEach(f => console.log(`  - ${f}`));
        }

        // Validation
        if (answerCount === 0) {
            console.error('\n❌ FAIL: No answers detected!');
            process.exit(1);
        }

        if (expectedCount > 0 && answerCount !== expectedCount) {
            console.warn(`\n⚠ WARNING: Answer count (${answerCount}) != expected (${expectedCount})`);
        }

        console.log('\n✅ Verification passed.');
        console.log(`\nOutput directory: ${outputDir}`);

    } catch (err) {
        console.error('Error:', err.message);
        process.exit(1);
    }
}

main().catch(console.error);
