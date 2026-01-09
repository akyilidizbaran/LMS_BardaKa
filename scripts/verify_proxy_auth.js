const https = require('https');
const http = require('http');
const { URL } = require('url');

// Config
const BASE_URL = process.env.BASE_URL || 'https://localhost';
const DEV_EMAIL = process.env.DEV_LOGIN_EMAIL || 'proxy_test@example.com';

// Trust self-signed certs for local Caddy
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

/**
 * Helper to make HTTP/HTTPS requests with Redirect Support (307/308 preserve method)
 */
const request = (method, url, body = null, headers = {}, redirectCount = 0) => {
    return new Promise((resolve, reject) => {
        if (redirectCount > 5) {
            return reject(new Error('Too many redirects'));
        }

        const parsedUrl = new URL(url);
        const lib = parsedUrl.protocol === 'https:' ? https : http;

        const options = {
            hostname: parsedUrl.hostname,
            port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
            path: parsedUrl.pathname + parsedUrl.search,
            method: method,
            headers: {
                'Content-Type': 'application/json',
                ...headers
            },
            rejectUnauthorized: false // Explicit check
        };

        const req = lib.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                // Handle Redirects
                if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
                    const nextUrl = new URL(res.headers.location, url).toString();
                    console.log(`   -> Redirecting (${res.statusCode}) to ${nextUrl}...`);

                    // 307/308 preserve method and body. Others force GET.
                    const preserve = [307, 308].includes(res.statusCode);
                    const nextMethod = preserve ? method : 'GET';
                    const nextBody = preserve ? body : null;

                    return request(nextMethod, nextUrl, nextBody, headers, redirectCount + 1)
                        .then(resolve)
                        .catch(reject);
                }

                resolve({ statusCode: res.statusCode, headers: res.headers, body: data });
            });
        });

        req.on('error', (e) => reject(e));

        if (body) {
            req.write(JSON.stringify(body));
        }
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
    console.log('--- verify_proxy_auth.js (HTTPS Aware) ---');
    console.log(`Target: ${BASE_URL}`);

    try {
        // 0. Wait for Readiness
        await waitFor(`${BASE_URL}/api/health`);

        // 1. Dev Login
        console.log(`Step 1: POST /api/auth/dev-login (Email: ${DEV_EMAIL})`);
        const loginUrl = `${BASE_URL}/api/auth/dev-login`;
        const loginRes = await request('POST', loginUrl, { email: DEV_EMAIL, role: 'student' });

        if (loginRes.statusCode !== 200) {
            console.error('FAIL: Login status', loginRes.statusCode);
            console.error('   -> Body:', loginRes.body);
            process.exit(1);
        }

        const setCookie = loginRes.headers['set-cookie'];
        console.log('   -> Login OK.');

        let cookieVal = null;
        let token = null;

        // Extract token/cookie
        if (setCookie) {
            console.log('   -> Set-Cookie Header Present.');
            // Combine cookies if multiple
            const cookies = setCookie.map(s => s.split(';')[0]).join('; ');
            cookieVal = cookies;

            // Check Secure
            const isSecure = setCookie.some(s => s.toLowerCase().includes('secure'));
            console.log(`   -> Cookie Secure Flag: ${isSecure ? 'YES' : 'NO'}`);
        }

        // Check Body for token fallback
        try {
            const body = JSON.parse(loginRes.body);
            if (body.token) {
                token = body.token;
                if (!cookieVal) {
                    // Fallback if no cookie set (should not happen with our fix, but good safety)
                    console.warn('   -> WARN: No Set-Cookie. Using body token.');
                    cookieVal = `access_token=${token}`; // Assuming default name
                }
            }
        } catch (e) { /* ignore json parse error */ }

        if (!cookieVal) {
            console.error('FAIL: No cookie or token received.');
            process.exit(1);
        }

        // 2. Verify Session (/me)
        console.log('Step 2: GET /api/auth/me');
        const meUrl = `${BASE_URL}/api/auth/me`;
        const meRes = await request('GET', meUrl, null, { 'Cookie': cookieVal });

        if (meRes.statusCode === 200) {
            console.log('   -> /me Response: 200 OK');
            try {
                const data = JSON.parse(meRes.body);
                console.log(`   -> User: ${data.email} (${data.role})`);
                console.log('PASS: Auth Proxy Flow Verified (HTTPS + Redirects)');
                process.exit(0);
            } catch (e) {
                console.error('FAIL: Invalid JSON from /me');
                process.exit(1);
            }
        } else {
            console.error('FAIL: /me status', meRes.statusCode);
            console.error('   -> Body:', meRes.body);
            process.exit(1);
        }

    } catch (e) {
        console.error('FAIL: Exception', e.message);
        process.exit(1);
    }
})();
