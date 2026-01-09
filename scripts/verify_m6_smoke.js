const https = require('https');
const { URL } = require('url');

// Config
const BASE_URL = process.env.BASE_URL || 'https://localhost';
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // For local smoke testing

const request = (method, path, body = null, headers = {}) => {
    return new Promise((resolve, reject) => {
        const url = new URL(`${BASE_URL}${path}`);
        const opts = {
            method,
            headers: { 'Content-Type': 'application/json', ...headers },
            rejectUnauthorized: false
        };

        const req = https.request(url, opts, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: data }));
        });
        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
};

const waitFor = async (url, timeoutMs = 30000, intervalMs = 500) => {
    console.log(`Waiting for ${url} (Timeout: ${timeoutMs}ms)...`);
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        try {
            const res = await request('GET', url);
            if (res.statusCode === 200) {
                console.log('   -> Service Ready!');
                return true;
            }
        } catch (e) { /* ignore connection errors */ }
        await new Promise(r => setTimeout(r, intervalMs));
    }
    throw new Error('Service Timeout: Health check failed');
};

(async () => {
    console.log(`SMOKE TEST TARGET: ${BASE_URL}`);

    try {
        // 0. Wait for Readiness
        await waitFor('/api/health');

        // 1. Health (Double Check)
        const hRes = await request('GET', '/api/health');
        if (hRes.statusCode !== 200) throw new Error(`Health status ${hRes.statusCode}`);
        console.log('PASS: /api/health');

        // 2. Auth Login (Dev)
        const lRes = await request('POST', '/api/auth/dev-login', {}); // Relies on default email
        if (lRes.statusCode !== 200) throw new Error(`Login status ${lRes.statusCode} - ${lRes.body}`);

        const cookies = lRes.headers['set-cookie'];
        if (!cookies) throw new Error('No cookies set');
        const cookie = cookies.map(c => c.split(';')[0]).join('; ');
        console.log('PASS: /api/auth/dev-login');

        // 3. Me
        const mRes = await request('GET', '/api/auth/me', null, { Cookie: cookie });
        if (mRes.statusCode !== 200) throw new Error(`Me status ${mRes.statusCode}`);
        const user = JSON.parse(mRes.body);
        console.log(`PASS: /api/auth/me (User: ${user.email})`);

        // 4. Create Course (Admin Check) - Assuming Dev Login is Admin or upgraded manually?
        // Dev Login default is student usually, unless email matches admin.
        // We won't block smoke test on this unless we know we are admin.
        // Just verify read access.
        if (user.role === 'admin') {
            // Try list courses
            const cRes = await request('GET', '/api/courses', null, { Cookie: cookie });
            if (cRes.statusCode !== 200) throw new Error('Failed to list courses as admin');
            console.log('PASS: Admin List Courses');
        }

        console.log('--- ALL CHECKS PASSED ---');
        process.exit(0);

    } catch (e) {
        console.error('FAIL:', e.message);
        process.exit(1);
    }
})();
