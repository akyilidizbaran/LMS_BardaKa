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
        console.log('Login...');
        const login = await request('POST', '/api/auth/dev-login', { email: 'admin@val.test', role: 'admin', name: 'Val Admin' });
        const cookie = extractCookie(login.headers);

        console.log('Sending Invalid Payload...');
        const res = await request('POST', '/api/courses', { code: 'A', title: 'Valid' }, cookie);

        console.log('Status:', res.status);
        console.log('Body:', res.data);

    } catch (e) {
        console.error(e);
    }
})();
