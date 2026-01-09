/**
 * verify_m3_features.js
 * Verifies M3 backend features: Push Token Registration
 */

const http = require('http');
const { Pool } = require('pg');

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';
const STUDENT_EMAIL = process.env.TEST_STUDENT_EMAIL || 'student@example.com';
const STUDENT_PASSWORD = process.env.TEST_STUDENT_PASSWORD || '123456789';

const pool = new Pool({
    user: process.env.DB_USER || 'lms',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || 'lms',
    password: process.env.DB_PASSWORD || 'lms_password',
    port: process.env.DB_PORT || 5432,
});

function request(method, path, body = null, token = null) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, BASE_URL);
        const options = {
            method,
            hostname: url.hostname,
            port: url.port || 80,
            path: url.pathname + url.search,
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {})
            }
        };

        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve({ status: res.statusCode, data: JSON.parse(data) });
                } catch {
                    resolve({ status: res.statusCode, data });
                }
            });
        });

        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
}

async function main() {
    console.log('=== M3 Features Verification ===\n');
    let passed = 0, failed = 0;

    const log = (step, success, detail = '') => {
        const icon = success ? '✓' : '✗';
        console.log(`${icon} ${step}${detail ? ': ' + detail : ''}`);
        success ? passed++ : failed++;
    };

    try {
        // 1. Login
        console.log('1. Login...');
        const loginRes = await request('POST', '/api/auth/login', { email: STUDENT_EMAIL, password: STUDENT_PASSWORD });
        if (loginRes.status !== 200 || !loginRes.data?.token) {
            log('Login', false);
            throw new Error('Login failed');
        }
        const token = loginRes.data.token;
        const userId = loginRes.data.user.id;
        log('Login', true, `userId=${userId}`);

        // 2. Register Push Token
        console.log('\n2. Register Push Token...');
        const pushToken = 'ExponentPushToken[TestToken123]';
        const regRes = await request('POST', '/api/auth/push-token', {
            token: pushToken,
            platform: 'ios'
        }, token);
        log('Register endpoint', regRes.status === 200);

        // 3. Verify DB
        console.log('\n3. Verify DB Entry...');
        const dbRes = await pool.query('SELECT * FROM push_tokens WHERE token = $1', [pushToken]);
        if (dbRes.rows.length > 0) {
            console.log('  DB Row:', dbRes.rows[0]);
            console.log('  Expected UserId:', userId);
        } else {
            console.log('  No rows found in DB');
        }

        const exists = dbRes.rows.length === 1 && dbRes.rows[0].user_id === userId;
        log('DB verification', exists, exists ? 'Found' : 'Mismatch/Missing');
        if (!exists) throw new Error('Token verification failed');

        // 4. Update Token (Upsert check)
        console.log('\n4. Upsert (Update Platform)...');
        const upRes = await request('POST', '/api/auth/push-token', {
            token: pushToken,
            platform: 'android'
        }, token);
        log('Upsert endpoint', upRes.status === 200);

        const checkUp = await pool.query('SELECT platform FROM push_tokens WHERE token = $1', [pushToken]);
        log('Platform updated', checkUp.rows[0].platform === 'android');

        // 5. Unregister Token
        console.log('\n5. Unregister Token...');
        const delRes = await request('DELETE', '/api/auth/push-token', {
            token: pushToken
        }, token);
        log('Unregister endpoint', delRes.status === 200);

        const checkDel = await pool.query('SELECT * FROM push_tokens WHERE token = $1', [pushToken]);
        log('DB deletion', checkDel.rows.length === 0);

    } catch (err) {
        console.error('\nFatal error:', err.message);
        failed++;
    } finally {
        await pool.end();
    }

    console.log('\n=== RESULT ===');
    console.log(`Passed: ${passed}, Failed: ${failed}`);
    process.exit(failed > 0 ? 1 : 0);
}

main();
