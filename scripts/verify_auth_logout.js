const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const API_URL = 'http://localhost/api';

const client = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));

async function run() {
    console.log('=== Auth Logout Verification ===\n');

    try {
        // 1. Login
        console.log('1. Login...');
        const loginRes = await client.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });
        if (loginRes.status !== 200) throw new Error('Login failed');
        console.log('   ✓ Logged in');

        // 2. Check Me
        console.log('2. Check Session (Me)...');
        const meRes = await client.get('/auth/me');
        if (meRes.status !== 200) throw new Error('Me failed');
        console.log('   ✓ Session Active');

        // 3. Logout
        console.log('3. Logout...');
        const logoutRes = await client.post('/auth/logout');
        if (logoutRes.status !== 200) throw new Error('Logout failed');

        // Check if cookie is cleared in jar? 
        // tough-cookie handles processing set-cookie. If cleared, next request sends nothing.
        console.log('   ✓ Logout called');

        // 4. Check Me again (Should fail)
        console.log('4. Check Session (Me) - Expect 401...');
        try {
            await client.get('/auth/me');
            throw new Error('Session still active after logout!');
        } catch (err) {
            if (err.response && err.response.status === 401) {
                console.log('   ✓ Session Cleared (401 received)');
            } else {
                throw err;
            }
        }

        // 5. Re-Login
        console.log('5. Re-Login...');
        await client.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });
        const meRes2 = await client.get('/auth/me');
        if (meRes2.status !== 200) throw new Error('Re-login failed');
        console.log('   ✓ Re-Login Successful');

        console.log('\n=== LOGOUT TEST PASSED ===');

    } catch (err) {
        console.error('\nFAILED:', err.message);
        process.exit(1);
    }
}

run();
