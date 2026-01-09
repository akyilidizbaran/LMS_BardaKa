const jwt = require('jsonwebtoken');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Client } = require('pg');

// 1. Setup Env/Tokens
const secret = 'my_super_secure_secret_123'; // Hardcoded for verification speed if local ignores .env or use fs read
// Better: Read actual secret or assume known for verifying FIXES. 
// "backend/.env" says JWT_ACCESS_SECRET=... let's read it properly to be robust.
const envContent = fs.readFileSync(path.join(__dirname, '../secrets/app.env'), 'utf8');
const secretMatch = envContent.match(/JWT_ACCESS_SECRET=(.+)/);
const JWT_SECRET = secretMatch ? secretMatch[1].trim() : 'secret';

const pgConfig = { connectionString: 'postgres://lms:password@localhost:5432/lms' };
// Wait, previous password was 'e1f2g3h4...'. Let's read .env or use known one.
// The user provided 'e1f2g3h4...' previously.
const DB_PASS = 'e1f2g3h4-9999-8888-7777-666655554444';
const DB_CONN = `postgres://lms:${DB_PASS}@localhost:5432/lms`;

const client = new Client({ connectionString: DB_CONN });

const request = (method, path, body, token) => {
    return new Promise((resolve) => {
        const opts = {
            hostname: 'localhost', port: 3000, path, method,
            headers: {
                'Content-Type': 'application/json',
                'Cookie': `access_token=${token}`
            }
        };
        const req = http.request(opts, (res) => {
            let d = ''; res.on('data', c => d += c);
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(d || '{}') }));
        });
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
};

const run = async () => {
    try {
        await client.connect();
        console.log('--- ENROLLMENT FIX VERIFICATION ---');

        // 1. Get/Create Admin
        let adminRes = await client.query("SELECT * FROM users WHERE role='admin' LIMIT 1");
        if (adminRes.rows.length === 0) { console.log('No Admin'); process.exit(1); }
        const admin = adminRes.rows[0];
        const adminToken = jwt.sign({ id: admin.id, role: 'admin', email: admin.email }, JWT_SECRET, { expiresIn: '1h' });

        // 2. Create Course (as Admin)
        const cCode = 'TEST_' + Date.now();
        console.log(`Step 1: Admin creating course ${cCode}`);
        const cRes = await request('POST', '/api/courses', { code: cCode, title: 'Enroll Test' }, adminToken);
        if (cRes.status !== 201) throw new Error('Course make fail');
        const courseId = cRes.body.id;

        // 3. Admin enrolls NEW Instructor (Placeholder flow)
        const instEmail = `inst_${Date.now()}@test.com`;
        console.log(`Step 2: Admin enrolling NEW Instructor (${instEmail})`);
        const e1 = await request('POST', `/api/courses/${courseId}/enroll`, { email: instEmail, roleInCourse: 'instructor' }, adminToken);
        if (e1.status !== 200) { console.log(e1); throw new Error('Admin enroll instructor failed'); }
        const instUserId = e1.body.enrolled.userId;

        // 4. Admin enrolls NEW Student (Placeholder flow)
        const studEmail = `stud_${Date.now()}@test.com`;
        console.log(`Step 3: Admin enrolling NEW Student (${studEmail})`);
        const e2 = await request('POST', `/api/courses/${courseId}/enroll`, { email: studEmail, roleInCourse: 'student' }, adminToken);
        if (e2.status !== 200) throw new Error('Admin enroll student failed');

        // 5. INSTRUCTOR ACTING
        // Generate Instructor Token
        const instToken = jwt.sign({ id: instUserId, role: 'student', email: instEmail }, JWT_SECRET, { expiresIn: '1h' });
        // Note: Global role is 'student' by default for placeholders. Course role is 'instructor'.
        // Wait, RBAC middleware checks `req.user.role`. 
        // If placeholder mechanism sets global role 'student', middleware `requireRole(['admin'])` checks global role.
        // But our NEW `enroll` logic checks: if admin OR if instructor in course.
        // BUT wait, `req.user.role` comes from Token. 
        // We need to confirm global role. The placeholder creation sets global role to 'student' (Line 160 in courses.js).
        // My Logic: 
        /* 
           if (req.user.role === 'admin') { ... } 
           else { 
             check enrollments... 
           }
        */
        // So even if global role is 'student', it enters the "else" block, then checks DB for 'instructor' in specific course. 
        // Logic holds.

        // 6. Instructor enrolls NEW Student
        const studEmail2 = `stud2_${Date.now()}@test.com`;
        console.log(`Step 4: Instructor enrolling Student (${studEmail2})`);
        const e3 = await request('POST', `/api/courses/${courseId}/enroll`, { email: studEmail2, roleInCourse: 'student' }, instToken);
        if (e3.status !== 200) { console.log(e3); throw new Error(`Instructor failed to enroll student: ${JSON.stringify(e3.body)}`); }

        // 7. Instructor tries to enroll Instructor (Should FAIL)
        console.log(`Step 5: Instructor trying to enroll another Instructor (Should Fail)`);
        const e4 = await request('POST', `/api/courses/${courseId}/enroll`, { email: `bad_${Date.now()}@test.com`, roleInCourse: 'instructor' }, instToken);
        if (e4.status !== 403) throw new Error(`Instructor managed to enroll instructor! Status: ${e4.status}`);

        console.log('ALL PASS');

    } catch (e) {
        console.error('FAIL:', e.message);
    } finally {
        await client.end();
    }
};

run();
