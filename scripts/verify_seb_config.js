const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const API_URL = 'http://localhost/api';
const client = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));

async function run() {
    console.log('=== SEB Config Verification ===\n');

    try {
        // 1. Login Admin to create exam
        console.log('1. Admin Setup...');
        await client.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        const courseRes = await client.post('/courses', { code: 'SEB101', title: 'SEB Test' });
        const courseId = courseRes.data.id;

        const examRes = await client.post('/exams', {
            courseId,
            title: 'SEB Exam',
            sebRequired: true,
            timeLimitMinutes: 30
        });
        const examId = examRes.data.id;

        // Publish
        await client.patch(`/exams/${examId}`, { status: 'published' });
        console.log(`   ✓ Exam Created: ${examId}`);

        // 2. Login Student
        console.log('\n2. Student Login...');
        await client.post('/auth/dev-login', { email: 'student@example.com', role: 'student' });

        // Enroll
        // (Must use admin client or enrolling endpoint? Admin already logged out by student login if same client instance?
        // Wait, same client instance shares jar? Yes. So I need separate clients or re-login.
        // Actually I need to enroll student while admin. Restart flow.)
    } catch (e) { }

    // Better flow:
}

async function main() {
    try {
        const adminClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
        const studentClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));

        console.log('1. Admin: Create Exam & Enroll Student...');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        const cRes = await adminClient.post('/courses', { code: `SEB-${Date.now()}`, title: 'SEB Test' });
        const cId = cRes.data.id;

        const eRes = await adminClient.post('/exams', { courseId: cId, title: 'SEB Exam', sebRequired: true });
        const eId = eRes.data.id;
        await adminClient.patch(`/exams/${eId}`, { status: 'published' });

        await adminClient.post(`/courses/${cId}/enroll`, { email: 'student@example.com', roleInCourse: 'student' });
        console.log('   ✓ Setup Done');

        console.log('2. Student: Fetch Config...');
        await studentClient.post('/auth/dev-login', { email: 'student@example.com', role: 'student' });

        const confRes = await studentClient.get(`/exams/${eId}/config.seb`);

        if (!confRes.headers['content-type'].includes('application/seb')) throw new Error(`Wrong Content-Type: ${confRes.headers['content-type']}`);
        if (!confRes.data.includes('<string>http://')) throw new Error('Invalid XML content');

        console.log('   ✓ Config Downloaded (Size: ' + confRes.data.length + ')');
        console.log('   ✓ Content-Type: application/seb');

        console.log('\n=== SEB CONFIG TEST PASSED ===');

    } catch (err) {
        console.error('FAILED:', err.message);
        if (err.response) console.error('Response:', err.response.data);
        process.exit(1);
    }
}

main();
