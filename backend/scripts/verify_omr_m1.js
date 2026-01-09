/**
 * OMR M1 Verification Script
 * Tests OMR endpoints: presign, jobs, status
 * 
 * Usage:
 *   node scripts/verify_omr_m1.js
 * 
 * Environment:
 *   API_BASE_URL - Backend URL (default: http://localhost:3000)
 *   TEST_EMAIL   - Test user email
 *   TEST_PASSWORD - Test user password
 *   DRY_RUN      - If "true", skip actual file upload tests
 */

const fs = require('fs');
const path = require('path');

const API_BASE = process.env.API_BASE_URL || 'http://localhost:3000';
const TEST_EMAIL = process.env.TEST_EMAIL || 'student@test.com';
const TEST_PASSWORD = process.env.TEST_PASSWORD || 'password123';
const DRY_RUN = process.env.DRY_RUN === 'true';

const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'omr_sample.png');

let token = null;
let passed = 0;
let failed = 0;

async function fetchJson(url, options = {}) {
    const fetch = (await import('node-fetch')).default;
    const headers = {
        'Content-Type': 'application/json',
        ...(token ? { 'Authorization': `Bearer ${token}` } : {}),
        ...options.headers
    };

    const response = await fetch(url, { ...options, headers });
    const text = await response.text();

    try {
        return { status: response.status, data: JSON.parse(text) };
    } catch {
        return { status: response.status, data: text };
    }
}

async function fetchRaw(url, options = {}) {
    const fetch = (await import('node-fetch')).default;
    return await fetch(url, options);
}

function check(name, condition, details = '') {
    if (condition) {
        console.log(`  ✅ ${name}`);
        passed++;
    } else {
        console.log(`  ❌ ${name} ${details}`);
        failed++;
    }
}

async function login() {
    console.log('\n📋 Logging in...');

    // Try dev-login first (more reliable for scripts)
    let res = await fetchJson(`${API_BASE}/api/auth/dev-login`, {
        method: 'POST',
        body: JSON.stringify({ email: TEST_EMAIL, role: 'student' })
    });

    if (res.status !== 200) {
        console.log(`  ℹ️  dev-login failed (${res.status}): ${JSON.stringify(res.data)}`);
        console.log('  ℹ️  Trying standard login...');
        res = await fetchJson(`${API_BASE}/api/auth/login`, {
            method: 'POST',
            body: JSON.stringify({ email: TEST_EMAIL, password: TEST_PASSWORD })
        });
    }

    if (res.status === 200 && (res.data.token || res.data.accessToken)) {
        token = res.data.token || res.data.accessToken;
        console.log(`  ✅ Login successful as ${TEST_EMAIL}`);
        return true;
    } else {
        console.log(`  ❌ Login failed: ${JSON.stringify(res.data)}`);
        return false;
    }
}

async function testPresign() {
    console.log('\n📋 Testing POST /api/omr/upload/presign');

    const res = await fetchJson(`${API_BASE}/api/omr/upload/presign`, {
        method: 'POST',
        body: JSON.stringify({
            filename: 'test.png',
            mime: 'image/png',
            source: 'web',
            inputType: 'image'
        })
    });

    check('Returns 200', res.status === 200);
    check('Has uploadUrl', res.data && typeof res.data.uploadUrl === 'string');
    check('Has objectKey', res.data && typeof res.data.objectKey === 'string');
    check('Has jobId', res.data && typeof res.data.jobId === 'string');
    check('Has expiresAt', res.data && res.data.expiresAt);

    // Validate object key prefix
    if (res.data && res.data.objectKey) {
        check('ObjectKey starts with omr/uploads/', res.data.objectKey.startsWith('omr/uploads/'));
    }

    return res.data;
}

async function testPresignValidation() {
    console.log('\n📋 Testing presign validation');

    // Missing fields
    const res1 = await fetchJson(`${API_BASE}/api/omr/upload/presign`, {
        method: 'POST',
        body: JSON.stringify({})
    });
    check('Rejects missing fields', res1.status === 400);

    // Invalid source
    const res2 = await fetchJson(`${API_BASE}/api/omr/upload/presign`, {
        method: 'POST',
        body: JSON.stringify({
            filename: 'test.png',
            mime: 'image/png',
            source: 'invalid',
            inputType: 'image'
        })
    });
    check('Rejects invalid source', res2.status === 400);

    // Invalid mime for image
    const res3 = await fetchJson(`${API_BASE}/api/omr/upload/presign`, {
        method: 'POST',
        body: JSON.stringify({
            filename: 'test.exe',
            mime: 'application/exe',
            source: 'web',
            inputType: 'image'
        })
    });
    check('Rejects invalid image mime', res3.status === 400);
}

async function testTemplates() {
    console.log('\n📋 Testing GET /api/omr/templates');

    const res = await fetchJson(`${API_BASE}/api/omr/templates`);

    if (res.status !== 200) {
        console.log(`  ❌ Error: ${JSON.stringify(res.data)}`);
    }

    check('Returns 200', res.status === 200);
    check('Returns array', Array.isArray(res.data));

    if (Array.isArray(res.data) && res.data.length > 0) {
        check('Has default_v1 template', res.data.some(t => t.key === 'default_v1'));
        check('Template has id', res.data[0].id != null);
        check('Template has name', res.data[0].name != null);
    }
}

async function testStatus() {
    console.log('\n📋 Testing GET /api/omr/status');

    const res = await fetchJson(`${API_BASE}/api/omr/status`);

    check('Returns 200', res.status === 200);
    check('Has workerAvailable field', 'workerAvailable' in res.data);

    if (res.data.workerAvailable) {
        console.log('  ℹ️  Python worker is available');
    } else {
        console.log(`  ⚠️  Python worker not available: ${res.data.error || 'unknown'}`);
        // Log if we can debug
    }
}

async function testCreateJob(presignData) {
    console.log('\n📋 Testing POST /api/omr/jobs');

    const res = await fetchJson(`${API_BASE}/api/omr/jobs`, {
        method: 'POST',
        body: JSON.stringify({
            objectKey: presignData.objectKey,
            inputType: 'image',
            source: 'web'
        })
    });

    check('Returns 200', res.status === 200);
    check('Has jobId', res.data && res.data.jobId);
    check('Has status', res.data && res.data.status);

    return res.data;
}

async function testGetJob(jobId) {
    console.log('\n📋 Testing GET /api/omr/jobs/:id');

    const res = await fetchJson(`${API_BASE}/api/omr/jobs/${jobId}`);

    check('Returns 200', res.status === 200);
    check('Has id', res.data && res.data.id === jobId);
    check('Has status', res.data && res.data.status);
    check('Has inputType', res.data && res.data.inputType);
    check('Has createdAt', res.data && res.data.createdAt);

    return res.data;
}

async function testForbiddenAccess(jobId) {
    console.log('\n📋 Testing forbidden access (no token)');

    const savedToken = token;
    token = null;

    const res = await fetchJson(`${API_BASE}/api/omr/jobs/${jobId}`);
    check('Returns 401 without token', res.status === 401);

    token = savedToken;
}

async function testFullFlow() {
    console.log('\n📋 Testing full flow with fixture file');

    if (!fs.existsSync(FIXTURE_PATH)) {
        console.log(`  ⚠️  Fixture not found: ${FIXTURE_PATH}`);
        console.log('  ℹ️  Skipping full flow test. Create fixtures/omr_sample.png to test.');
        return;
    }

    // Get presign
    const presign = await fetchJson(`${API_BASE}/api/omr/upload/presign`, {
        method: 'POST',
        body: JSON.stringify({
            filename: 'omr_sample.png',
            mime: 'image/png',
            source: 'web',
            inputType: 'image'
        })
    });

    if (presign.status !== 200) {
        console.log('  ❌ Failed to get presign URL');
        failed++;
        return;
    }

    // Upload file
    const fileBuffer = fs.readFileSync(FIXTURE_PATH);

    // Fix: Force localhost to avoid timeout, but preserve Host header for signature
    let uploadUrl = presign.data.uploadUrl;
    const urlObj = new URL(uploadUrl);
    const headers = { 'Content-Type': 'image/png' };

    if (uploadUrl.includes(':9000') && !uploadUrl.includes('localhost')) {
        // We are likely on a LAN IP that times out via loopback
        headers['Host'] = urlObj.host; // IMPORTANT: Signatures match this host
        uploadUrl = uploadUrl.replace(urlObj.host, 'localhost:9000');
    }

    const uploadRes = await fetchRaw(uploadUrl, {
        method: 'PUT',
        body: fileBuffer,
        headers: headers // Explicit host header
    });

    check('File upload succeeds', uploadRes.status >= 200 && uploadRes.status < 300);

    // Create job
    const job = await fetchJson(`${API_BASE}/api/omr/jobs`, {
        method: 'POST',
        body: JSON.stringify({
            objectKey: presign.data.objectKey,
            inputType: 'image',
            source: 'web'
        })
    });

    check('Job created', job.status === 200 && job.data.jobId);

    // Poll for completion (max 30s)
    const jobId = job.data.jobId;
    let attempts = 0;
    let finalStatus = null;

    while (attempts < 15) {
        await new Promise(r => setTimeout(r, 2000));
        const status = await fetchJson(`${API_BASE}/api/omr/jobs/${jobId}`);
        finalStatus = status.data;

        console.log(`  ℹ️  Job status: ${status.data.status}`);

        if (['ready', 'confirmed', 'failed'].includes(status.data.status)) {
            break;
        }
        attempts++;
    }

    if (finalStatus.status === 'ready') {
        check('Job completed successfully', true);
        check('Has resultJson', finalStatus.resultJson != null);
        check('Has answers array',
            finalStatus.resultJson && Array.isArray(finalStatus.resultJson.answers));
        check('Has previewUrl', finalStatus.previewUrl != null);

        // Test confirm
        if (finalStatus.resultJson && finalStatus.resultJson.answers) {
            const confirmRes = await fetchJson(`${API_BASE}/api/omr/jobs/${jobId}/confirm`, {
                method: 'POST',
                body: JSON.stringify({
                    confirmed: finalStatus.resultJson
                })
            });
            check('Confirm succeeds', confirmRes.status === 200 && confirmRes.data.ok);
        }

        // Test export
        const exportRes = await fetchJson(`${API_BASE}/api/omr/jobs/${jobId}/export`);
        check('Export succeeds', exportRes.status === 200);
        check('Export has answers', exportRes.data && exportRes.data.answers);

    } else if (finalStatus.status === 'failed') {
        console.log(`  ⚠️  Job failed: ${finalStatus.error}`);
        check('Job completed (failed)', false, finalStatus.error);
    } else {
        check('Job completed within timeout', false);
    }
}

async function main() {
    console.log('═══════════════════════════════════════════════════════');
    console.log('  OMR M1 Verification Script');
    console.log('═══════════════════════════════════════════════════════');
    console.log(`API: ${API_BASE}`);
    console.log(`DRY_RUN: ${DRY_RUN}`);

    // Login
    const loggedIn = await login();
    if (!loggedIn) {
        console.log('\n❌ Cannot continue without authentication');
        process.exit(1);
    }

    // Test endpoints
    await testTemplates();
    await testStatus();

    const presignData = await testPresign();
    await testPresignValidation();

    if (presignData && presignData.objectKey) {
        const jobData = await testCreateJob(presignData);

        if (jobData && jobData.jobId) {
            await testGetJob(jobData.jobId);
            await testForbiddenAccess(jobData.jobId);
        }
    }

    // Full flow test
    if (!DRY_RUN) {
        await testFullFlow();
    } else {
        console.log('\n⚠️  DRY_RUN=true, skipping full flow test');
    }

    // Summary
    console.log('\n═══════════════════════════════════════════════════════');
    console.log(`  Results: ${passed} passed, ${failed} failed`);
    console.log('═══════════════════════════════════════════════════════');

    process.exit(failed > 0 ? 1 : 0);
}

main().catch(err => {
    console.error('Script error:', err);
    process.exit(1);
});
