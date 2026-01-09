const http = require('http');

const request = (method, path, body, cookie = '') => new Promise((resolve, reject) => {
    const url = new URL(path, 'http://localhost');
    const opts = {
        hostname: url.hostname,
        port: 80,
        path: url.pathname + url.search,
        method,
        headers: {
            'Content-Type': 'application/json',
            ...(cookie ? { Cookie: cookie } : {})
        }
    };
    const req = http.request(opts, res => {
        let d = '';
        res.on('data', c => d += c);
        res.on('end', () => resolve({ status: res.statusCode, data: d, headers: res.headers }));
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
});

const extractCookie = (headers) => {
    const setCookie = headers['set-cookie'];
    if (!setCookie) return '';
    return setCookie[0].split(';')[0];
};

(async () => {
    try {
        console.log('1. Logging in...');
        const login = await request('POST', '/api/auth/dev-login', { email: 'admin@debug.test', role: 'admin', name: 'Debug Admin' });
        if (login.status !== 200) {
            console.error('Login failed:', login.status, login.data);
            return;
        }
        const cookie = extractCookie(login.headers);
        console.log('Login OK. Cookie:', cookie.substring(0, 20));

        console.log('2. Creating Course...');
        // Payload matching UI exactly
        const payload = { code: 'DBG002', title: 'Debug Course 2' };
        const res = await request('POST', '/api/courses', payload, cookie);

        console.log('Create Status:', res.status);
        console.log('Create Body:', res.data);

        if (res.status === 201) {
            console.log('SUCCESS: Course created.');
            // Cleanup
            const created = JSON.parse(res.data);
            await request('DELETE', `/api/courses/${created.id}`, null, cookie);
        } else {
            console.log('FAILURE: Could not create course.');
        }

    } catch (e) {
        console.error('Script Error:', e);
    }
})();
