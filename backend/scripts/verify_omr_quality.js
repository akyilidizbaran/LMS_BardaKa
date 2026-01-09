/**
 * OMR Quality Verification Script
 * Tests the improved OMR detection with different question counts
 * 
 * Usage: 
 *   set OMR_DEBUG=1
 *   node backend/scripts/verify_omr_quality.js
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

async function runWorker(pythonCmd, inputPath, outputDir, expectedCount) {
    const template = JSON.parse(await fs.readFile(TEMPLATE_PATH, 'utf-8'));
    template.expectedQuestionCount = expectedCount;

    return new Promise((resolve, reject) => {
        const proc = spawn(pythonCmd, [
            WORKER_PATH,
            inputPath,
            JSON.stringify(template),
            outputDir
        ], { shell: false, timeout: 120000 });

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

async function testWithCount(pythonCmd, testImagePath, expectedCount) {
    console.log(`\n--- Testing with expectedQuestionCount=${expectedCount} ---`);

    const outputDir = path.join(FIXTURES_DIR, `output_${expectedCount}_${Date.now()}`);
    await fs.mkdir(outputDir, { recursive: true });

    const result = await runWorker(pythonCmd, testImagePath, outputDir, expectedCount);

    if (result.error) {
        console.error('   ❌ Error:', result.error);
        return false;
    }

    const resultJson = JSON.parse(await fs.readFile(result.resultPath, 'utf-8'));

    console.log('   Summary:');
    console.log('     Total answers:', resultJson.summary?.total);
    console.log('     Used count:', resultJson.summary?.usedCount);
    console.log('     Answered:', resultJson.summary?.answered);
    console.log('     Blank:', resultJson.summary?.blank);
    console.log('     Multi-mark:', resultJson.summary?.multiMarked);
    console.log('     Detected rows:', resultJson.summary?.detectedRows);
    console.log('     Detected blocks:', resultJson.summary?.detectedBlocks);

    console.log('   Meta:');
    console.log('     Corner markers:', resultJson.meta?.cornerMarkersFound ? '✅' : '⚠️');
    console.log('     Auto detection:', resultJson.meta?.autoDetectionUsed ? '✅' : '❌');
    console.log('     Processing:', resultJson.meta?.processingMs + 'ms');

    // Sample first 5 answers
    console.log('   Sample answers (first 5):');
    resultJson.answers.slice(0, 5).forEach(a => {
        const flagStr = a.flags?.length ? ` [${a.flags.join(',')}]` : '';
        console.log(`     Q${a.question}: ${a.answer || '—'} (${Math.round(a.confidence * 100)}%)${flagStr}`);
    });

    // Check quality metrics
    const qualityOk = resultJson.summary?.usedCount >= Math.min(expectedCount, resultJson.summary?.total || 0);
    const detectionOk = resultJson.meta?.autoDetectionUsed || resultJson.meta?.cornerMarkersFound;

    console.log('   Output:', outputDir);
    console.log('   Result:', qualityOk && detectionOk ? '✅ PASS' : '⚠️ CHECK');

    return { resultJson, outputDir, qualityOk };
}

async function main() {
    console.log('=== OMR Quality Verification ===\n');

    // Check Python
    console.log('1. Checking Python...');
    const pythonCmd = await findPython();
    if (!pythonCmd) {
        console.error('   ❌ Python not found');
        process.exit(1);
    }
    console.log('   ✅ Python:', pythonCmd);

    // Check fixture
    console.log('\n2. Looking for test fixture...');
    const extensions = ['.png', '.jpg', '.jpeg'];
    let testImagePath = null;

    for (const ext of extensions) {
        const p = path.join(FIXTURES_DIR, `sample_omr${ext}`);
        try {
            await fs.access(p);
            testImagePath = p;
            break;
        } catch { }
    }

    if (testImagePath) {
        console.log('   ✅ Found:', testImagePath);
    } else {
        testImagePath = path.join(FIXTURES_DIR, 'sample_omr.png'); // Default for error msg
        console.log('   ⚠️ No fixture found at:', path.join(FIXTURES_DIR, 'sample_omr.{png,jpg,jpeg}'));
        await fs.mkdir(FIXTURES_DIR, { recursive: true });
        await fs.writeFile(path.join(FIXTURES_DIR, 'README.md'), `# OMR Test Fixtures

Place a sample OMR form image here named \`sample_omr.png\`, \`sample_omr.jpg\`, or \`sample_omr.jpeg\`.

Requirements:
- 4 black square corner markers
- Bubble grid with 3 columns × N rows (A-E choices per column)
- A4 or similar proportions

Supported question counts: 50, 100, 150

Run: \`node backend/scripts/verify_omr_quality.js\`
`);
        console.log('   Created fixtures/README.md');
        console.log('\n=== Add sample_omr.png/jpg and re-run ===');
        process.exit(0);
    }

    // Test with different counts
    console.log('\n3. Running quality tests...');

    const testCounts = [50, 100, 150];
    const results = [];

    for (const count of testCounts) {
        try {
            const r = await testWithCount(pythonCmd, testImagePath, count);
            results.push({ count, ...r });
        } catch (e) {
            console.error(`   ❌ Test failed for count=${count}:`, e.message);
            results.push({ count, error: e.message });
        }
    }

    // Summary
    console.log('\n=== Summary ===');
    results.forEach(r => {
        if (r.error) {
            console.log(`Count ${r.count}: ❌ ERROR`);
        } else {
            const prefix = r.qualityOk ? '✅' : '⚠️';
            console.log(`Count ${r.count}: ${prefix} usedCount=${r.resultJson?.summary?.usedCount}`);
        }
    });

    const allPassed = results.every(r => !r.error && r.qualityOk);
    console.log('\n=== Final:', allPassed ? '✅ ALL PASS' : '⚠️ CHECK RESULTS', '===');

    process.exit(allPassed ? 0 : 1);
}

main().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});
