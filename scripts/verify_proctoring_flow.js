const https = require('https');
const http = require('http');

const BASE_URL = process.env.BASE_URL || 'http://localhost';

// Minimal 1x1 red JPEG in base64 (valid image)
const MINIMAL_JPEG_BASE64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRof' +
    'Hh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIy' +
    'MjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAED' +
    'ASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QA' +
    'FQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCw' +
    'AB//2Q==';

// Request helper
const request = (method, endpoint, body = null, headers = {}) => {
    return new Promise((resolve, reject) => {
        const url = `${BASE_URL}${endpoint}`;
        const isHttps = url.startsWith('https');
        const lib = isHttps ? https : http;

        const opts = {
            method,
            headers: { 'Content-Type': 'application/json', ...headers },
            rejectUnauthorized: false
        };

        const req = lib.request(url, opts, (res) => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const str = Buffer.concat(chunks).toString();
                let json = null;
                try { json = JSON.parse(str); } catch (e) { }
                resolve({
                    statusCode: res.statusCode,
                    headers: res.headers,
                    body: json || str
                });
            });
        });

        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
};

(async () => {
    try {
        console.log('--- Verify Proctoring Flow ---');

        // 1. Dev Login
        console.log('1. Logging in...');
        const login = await request('POST', '/api/auth/dev-login', { email: 'proctoring_test@example.com' });
        if (login.statusCode !== 200) throw new Error('Login failed: ' + JSON.stringify(login.body));
        const cookie = login.headers['set-cookie'].map(c => c.split(';')[0]).join('; ');
        console.log('   -> Login OK');

        const headers = {
            'Cookie': cookie,
            'User-Agent': 'SafeExamBrowser/3.0'
        };

        // 2. Get/Start Exam Session
        console.log('2. Getting exam session...');
        const active = await request('GET', '/api/exam/active', null, headers);
        if (active.statusCode !== 200) throw new Error('Get active failed: ' + JSON.stringify(active.body));

        let sessionId;
        if (active.body.session) {
            sessionId = active.body.session.id;
            console.log('   -> Existing session:', sessionId);
        } else {
            // Start new session
            const start = await request('POST', '/api/exam/start', { examId: active.body.exam.id }, headers);
            if (start.statusCode !== 200 && start.statusCode !== 201) throw new Error('Start failed');
            sessionId = start.body.session.id;
            console.log('   -> New session started:', sessionId);
        }

        // 3. Upload Proctoring Snapshot
        console.log('3. Uploading proctoring snapshot...');
        const snapshot = await request('POST', '/api/proctoring/snapshot', {
            sessionId: sessionId,
            imageBase64: MINIMAL_JPEG_BASE64
        }, headers);

        if (snapshot.statusCode !== 200) {
            throw new Error('Snapshot upload failed: ' + JSON.stringify(snapshot.body));
        }

        const objectKey = snapshot.body.objectKey;
        const size = snapshot.body.size;
        console.log(`   -> Upload OK: ${objectKey} (${size} bytes)`);

        // 4. Verify in DB (optional - just check response)
        if (!objectKey || !objectKey.includes('proctoring/')) {
            throw new Error('Invalid object key returned');
        }

        console.log('');
        console.log('--- PROCTORING PASS ---');
        console.log('');
        console.log('To verify in MinIO:');
        console.log(`  docker exec -it final-minio-1 sh -lc "mc stat myminio/lms-files/${objectKey}"`);
        console.log('');
        console.log('To view all proctoring uploads:');
        console.log('  docker exec -it final-minio-1 sh -lc "mc find myminio/lms-files/proctoring --name *.jpg"');

    } catch (e) {
        console.error('FAIL:', e.message);
        process.exit(1);
    }
})();
