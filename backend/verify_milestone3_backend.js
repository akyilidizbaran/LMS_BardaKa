const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const http = require('http');

// Load Secret
const envPath = path.join(__dirname, '../secrets/app.env');
const envContent = fs.readFileSync(envPath, 'utf8');
const secretMatch = envContent.match(/JWT_ACCESS_SECRET=(.+)/);
if (!secretMatch) { console.error('No Secret'); process.exit(1); }
const secret = secretMatch[1].trim();

// Token
const token = jwt.sign({ id: '00000000-0000-0000-0000-000000000000', role: 'admin', email: 'admin@test.com' }, secret, { expiresIn: '1h' });

const request = (method, path, body = null) => {
    return new Promise((resolve, reject) => {
        const opts = {
            hostname: 'localhost', port: 3000, path, method,
            headers: {
                'Cookie': `access_token=${token}`,
                'Content-Type': 'application/json'
            }
        };
        const req = http.request(opts, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => resolve({ status: res.statusCode, body: data }));
        });
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
};

(async () => {
    console.log('--- Verifying Backend Fix ---');

    // 1. List
    const list = await request('GET', '/api/materials/course/CC512');
    console.log(`GET Materials: ${list.status}`);
    if (list.status !== 200) process.exit(1);

    // 2. Create Material
    const mat = await request('POST', '/api/materials/course/CC512', { title: 'Test Link', kind: 'link', url: 'http://test.com' });
    console.log(`POST Material: ${mat.status}`);
    if (mat.status !== 201) { console.log(mat.body); process.exit(1); }

    // 3. Create Assignment
    const ass = await request('POST', '/api/assignments/course/CC512', { title: 'Test Ass', dueAt: '2025-12-31T23:59:00Z' });
    console.log(`POST Assignment: ${ass.status}`);
    if (ass.status !== 201) { console.log(ass.body); process.exit(1); }

    console.log('--- ALL PASS ---');
})();
