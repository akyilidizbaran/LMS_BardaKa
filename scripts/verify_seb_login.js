const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const API_URL = 'http://localhost/api';

async function main() {
    console.log('=== SEB Auth Handoff Verification ===\n');

    try {
        const adminClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
        // Student client initially has valid session to GET config
        const studentClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));

        // SEB client simulates the fresh browser (empty cookie jar)
        const sebClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));

        console.log('1. Admin: Create Course...');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });
        const cRes = await adminClient.post('/courses', { code: `SEB-AUTH-${Date.now()}`, title: 'SEB Auth Test' });
        if (!cRes.data.id) throw new Error('Course creation failed (no ID)');
        const cId = cRes.data.id;
        console.log(`   ✓ Course: ${cId}`);

        console.log('1.1 Admin: Create Exam...');
        let eRes;
        try {
            eRes = await adminClient.post('/exams', { courseId: cId, title: 'SEB Auth Exam' });
        } catch (e) {
            console.error('Exam Create Failed. Data sent:', { courseId: cId, title: 'SEB Auth Exam' });
            if (e.response) console.error('Response:', e.response.data);
            throw e;
        }
        const eId = eRes.data.id;
        console.log(`   ✓ Exam: ${eId}`);

        await adminClient.patch(`/exams/${eId}`, { status: 'published' });
        await adminClient.post(`/courses/${cId}/enroll`, { email: 'student@example.com', roleInCourse: 'student' });

        console.log('2. Student fetches Config...');
        const userRes = await studentClient.post('/auth/dev-login', { email: 'student@example.com', role: 'student' });
        const confRes = await studentClient.get(`/exams/${eId}/config.seb`);

        // Extract Token from XML
        const xml = confRes.data;
        const match = xml.match(/sebToken=([a-zA-Z0-9\._-]+)/);
        if (!match) throw new Error('No sebToken found in XML startURL');
        const token = match[1];
        console.log('   ✓ Token Extracted');

        console.log('3. SEB Client Exchange...');
        // Perform Exchange
        const loginRes = await sebClient.post('/auth/seb-login', { token });
        if (!loginRes.data.ok) throw new Error('Exchange failed');
        console.log('   ✓ Exchange Success');

        console.log('4. Verify Session...');
        // Should be able to access /me or similar
        const meRes = await sebClient.get('/me');
        if (meRes.data.email !== 'student@example.com') throw new Error('Wrong user logged in');
        console.log(`   ✓ Authenticated as: ${meRes.data.email}`);

        console.log('\n=== VERIFICATION PASSED ===');

    } catch (err) {
        console.error('FAILED:', err.message);
        if (err.response) console.error('Response:', err.response.data);
        process.exit(1);
    }
}

main();
