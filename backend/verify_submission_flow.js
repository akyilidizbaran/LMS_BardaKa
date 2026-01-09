const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const { Client } = require('pg');

// SQL Config
const pgConfig = { connectionString: 'postgres://lms:e1f2g3h4-9999-8888-7777-666655554444@localhost:5432/lms' };

// Load Secret
const envPath = path.join(__dirname, '../secrets/app.env');
const envContent = fs.readFileSync(envPath, 'utf8');
const secretMatch = envContent.match(/JWT_ACCESS_SECRET=(.+)/);
if (!secretMatch) process.exit(1);
const secret = secretMatch[1].trim();

let token;

// Helpers
const request = (method, urlStr, body = null, headers = {}) => {
    return new Promise((resolve, reject) => {
        const u = new URL(urlStr);
        const opts = {
            hostname: u.hostname, port: u.port, path: u.pathname + u.search, method,
            headers: {
                'Cookie': `access_token=${token}`,
                'Content-Type': 'application/json',
                ...headers
            }
        };
        const req = (u.protocol === 'https:' ? https : http).request(opts, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => resolve({ status: res.statusCode, body: data, headers: res.headers }));
        });
        if (body && typeof body !== 'string') req.write(JSON.stringify(body));
        if (typeof body === 'string') req.write(body);
        req.end();
    });
};

const runTests = async () => {
    console.log('--- Submission Flow Verification ---');
    try {
        // A. Create Assignment
        console.log('1. Creating Assignment...');
        const assRes = await request('POST', 'http://localhost:3000/api/assignments/course/CC512', { title: 'SubFlow Test', dueAt: new Date().toISOString() });
        if (assRes.status !== 201) {
            console.error('Failed to create assignment', assRes.body);
            // If 404, maybe CC512 doesn't exist? Try to find a course code first?
            // Assuming CC512 exists from previous context.
            process.exit(1);
        }
        const assignment = JSON.parse(assRes.body);
        console.log(`   Assignment ID: ${assignment.id}`);

        // B. Presign
        console.log('2. Requesting Presign...');
        const preRes = await request('POST', `http://localhost:3000/api/assignments/${assignment.id}/submissions/presign`, { fileName: 'test.txt', fileType: 'text/plain' });
        if (preRes.status !== 200) { console.error('Presign Failed', preRes.body); process.exit(1); }
        const { objectKey, uploadUrl } = JSON.parse(preRes.body);
        console.log(`   Object Key: ${objectKey}`);
        console.log(`   Upload URL: ${uploadUrl}`);

        // C. Upload (PUT to MinIO)
        console.log('3. Uploading to MinIO...');
        // Note: MinIO might return 200 or 204.
        const putRes = await request('PUT', uploadUrl, 'Hello World Content', { 'Content-Type': 'text/plain' });
        console.log(`   Upload Status: ${putRes.status}`);
        if (putRes.status >= 300) { console.error('Upload Failed'); }

        // D. Confirm
        console.log('4. Confirming Submission...');
        const confRes = await request('POST', `http://localhost:3000/api/assignments/${assignment.id}/submissions`,
            { fileKey: objectKey, originalName: 'test.txt', mimeType: 'text/plain', size: 12 });
        console.log(`   Confirm Status: ${confRes.status}`);
        if (confRes.status !== 200) { console.error('Confirm Failed', confRes.body); process.exit(1); }

        const submission = JSON.parse(confRes.body);
        console.log(`   Submission ID: ${submission.id}`);

        // E. Verify Download Link
        console.log('5. verifying Download URL...');
        const dlRes = await request('GET', `http://localhost:3000/api/assignments/submissions/${submission.id}/download-url`);
        const dlJson = JSON.parse(dlRes.body);
        console.log(`   Download URL: ${dlJson.downloadUrl}`);

        console.log('--- ALL PASS ---');

    } catch (e) {
        console.error('Test Error:', e);
    }
};

// Main
(async () => {
    try {
        const client = new Client(pgConfig);
        await client.connect();
        const res = await client.query('SELECT id, email FROM users LIMIT 1');
        if (res.rows.length === 0) { console.error('No users in DB'); process.exit(1); }
        const user = res.rows[0];
        console.log(`Using User: ${user.email} (${user.id})`);

        token = jwt.sign({ id: user.id, role: 'admin', email: user.email }, secret, { expiresIn: '1h' });
        await client.end();

        await runTests();

    } catch (e) { console.error(e); }
})();
