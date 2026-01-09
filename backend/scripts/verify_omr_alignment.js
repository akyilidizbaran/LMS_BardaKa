/**
 * OMR Alignment Verification Script
 * Tests the OMR worker directly without backend dependency
 * 
 * Usage: 
 *   set OMR_DEBUG=1
 *   node backend/scripts/verify_omr_alignment.js
 */

const path = require('path');
const fs = require('fs').promises;
const { spawn } = require('child_process');

// Set debug mode
process.env.OMR_DEBUG = '1';

const WORKER_PATH = path.join(__dirname, '..', 'omr', 'worker.py');
const TEMPLATE_PATH = path.join(__dirname, '..', 'omr', 'templates', 'default_v1.json');
const FIXTURES_DIR = path.join(__dirname, '..', 'omr', 'fixtures');

async function findPython() {
    const commands = ['python', 'python3', 'py'];
    for (const cmd of commands) {
        try {
            await new Promise((resolve, reject) => {
                const proc = spawn(cmd, ['--version'], { shell: true });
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

async function checkOpenCV(pythonCmd) {
    return new Promise((resolve, reject) => {
        const proc = spawn(pythonCmd, ['-c', 'import cv2; print(cv2.__version__)'], { shell: true });
        let stdout = '';
        proc.stdout.on('data', d => stdout += d);
        proc.on('close', code => {
            if (code === 0) resolve(stdout.trim());
            else reject(new Error('OpenCV not found'));
        });
        proc.on('error', reject);
    });
}

async function runWorker(pythonCmd, inputPath, outputDir) {
    const template = await fs.readFile(TEMPLATE_PATH, 'utf-8');

    return new Promise((resolve, reject) => {
        const proc = spawn(pythonCmd, [
            WORKER_PATH,
            inputPath,
            template,
            outputDir
        ], { shell: true });

        let stdout = '';
        let stderr = '';

        proc.stdout.on('data', d => stdout += d);
        proc.stderr.on('data', d => stderr += d);

        proc.on('close', code => {
            if (code !== 0) {
                reject(new Error(`Worker failed (code ${code}): ${stderr || stdout}`));
            } else {
                try {
                    resolve(JSON.parse(stdout));
                } catch {
                    reject(new Error(`Invalid output: ${stdout}`));
                }
            }
        });

        proc.on('error', reject);
    });
}

async function main() {
    console.log('=== OMR Alignment Verification (Direct) ===\n');

    // Step 1: Check Python
    console.log('1. Checking Python...');
    const pythonCmd = await findPython();
    if (!pythonCmd) {
        console.error('   ❌ Python not found');
        process.exit(1);
    }
    console.log('   ✅ Python:', pythonCmd);

    // Step 2: Check OpenCV
    console.log('\n2. Checking OpenCV...');
    try {
        const cvVersion = await checkOpenCV(pythonCmd);
        console.log('   ✅ OpenCV:', cvVersion);
    } catch (e) {
        console.error('   ❌ OpenCV not found. Run: pip install opencv-python numpy PyMuPDF');
        process.exit(1);
    }

    // Step 3: Check fixture
    console.log('\n3. Looking for test fixture...');
    const testImagePath = path.join(FIXTURES_DIR, 'sample_omr.png');

    let hasFixture = false;
    try {
        await fs.access(testImagePath);
        hasFixture = true;
        console.log('   ✅ Found:', testImagePath);
    } catch {
        console.log('   ⚠️  No fixture at:', testImagePath);

        // Create fixtures dir and readme
        await fs.mkdir(FIXTURES_DIR, { recursive: true });
        await fs.writeFile(path.join(FIXTURES_DIR, 'README.md'), `# OMR Test Fixtures

Place a sample OMR form image here named \`sample_omr.png\`.

Requirements:
- 4 black square corner markers
- Bubble grid in the answer area
- A4 or similar proportions

Then run: \`node backend/scripts/verify_omr_alignment.js\`
`);
        console.log('   Created fixtures/README.md');
        console.log('\n=== Add sample_omr.png and re-run ===');
        process.exit(0);
    }

    // Step 4: Run worker
    console.log('\n4. Running OMR worker...');
    const outputDir = path.join(FIXTURES_DIR, 'output_' + Date.now());
    await fs.mkdir(outputDir, { recursive: true });

    try {
        const result = await runWorker(pythonCmd, testImagePath, outputDir);
        console.log('   ✅ Worker completed');

        if (result.error) {
            console.error('   ❌ Worker error:', result.error);
            process.exit(1);
        }

        // Step 5: Read and verify results
        console.log('\n5. Verifying results...');
        const resultJson = JSON.parse(await fs.readFile(result.resultPath, 'utf-8'));

        console.log('   Template:', resultJson.templateKey);
        console.log('   Answers:', resultJson.answers?.length || 0);
        console.log('   Answered:', resultJson.summary?.answered || 0);
        console.log('   Blank:', resultJson.summary?.blank || 0);
        console.log('   Multi-mark:', resultJson.summary?.multiMarked || 0);
        console.log('   Corner markers:', resultJson.meta?.cornerMarkersFound ? '✅' : '⚠️');
        console.log('   Rough warp:', resultJson.meta?.roughWarpApplied ? '✅' : '❌');
        console.log('   Processing:', resultJson.meta?.processingMs + 'ms');

        if (resultJson.warnings?.length > 0) {
            console.log('\n   Warnings:');
            resultJson.warnings.slice(0, 5).forEach(w => console.log('   -', w));
            if (resultJson.warnings.length > 5) {
                console.log(`   ... and ${resultJson.warnings.length - 5} more`);
            }
        }

        // Check preview
        const previewExists = result.previewPath && await fs.access(result.previewPath).then(() => true).catch(() => false);
        console.log('\n   Preview:', previewExists ? '✅ ' + result.previewPath : '❌ not found');

        // Check debug images
        if (result.debugDir) {
            try {
                const debugFiles = await fs.readdir(result.debugDir);
                console.log('   Debug images:', debugFiles.length, 'files in', result.debugDir);
            } catch {
                console.log('   Debug images: none');
            }
        }

        // Summary
        const passed = (resultJson.answers?.length > 0) && previewExists;
        console.log('\n=== Result:', passed ? '✅ PASS' : '❌ FAIL', '===');

        if (passed) {
            console.log('\nOutput:', outputDir);
            console.log('Preview:', result.previewPath);
        }

        process.exit(passed ? 0 : 1);

    } catch (e) {
        console.error('   ❌ Worker error:', e.message);
        if (e.message.includes('traceback')) {
            console.error('\nPython traceback:\n', e.message);
        }
        process.exit(1);
    }
}

main().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});
