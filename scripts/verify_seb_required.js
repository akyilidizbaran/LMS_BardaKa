const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const API_URL = 'http://localhost/api';

// Clients with SEB headers
const adminClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const instructorClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const studentClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const sebClient = wrapper(axios.create({
    jar: new CookieJar(),
    withCredentials: true,
    baseURL: API_URL,
    headers: { 'x-safeexambrowser': '1' }
}));

async function run() {
    console.log('=== SEB Required Verification ===\n');

    let courseId, examId, catId, qId;
    const uniqueCode = `SEB-${Date.now()}`;

    try {
        // 1. Setup
        console.log('1. Setup (Admin)...');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        const cRes = await adminClient.post('/courses', { code: uniqueCode, title: 'SEB Test Course' });
        courseId = cRes.data.id;

        await adminClient.post('/auth/dev-login', { email: 'seb_inst@test.com', role: 'instructor' });
        await adminClient.post('/auth/dev-login', { email: 'seb_stu@test.com', role: 'student' });
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'seb_inst@test.com', roleInCourse: 'instructor' });
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'seb_stu@test.com', roleInCourse: 'student' });
        console.log('   ✓ Setup Done');

        // 2. Instructor: Create SEB-Required Exam
        console.log('\n2. Instructor: Create SEB-Required Exam...');
        await instructorClient.post('/auth/dev-login', { email: 'seb_inst@test.com' });

        // Create QBank Category + Question
        const catRes = await instructorClient.post('/qbank/categories', { name: `SEB-Cat-${Date.now()}`, courseId });
        catId = catRes.data.id;

        const qRes = await instructorClient.post('/qbank/questions', {
            categoryId: catId,
            type: 'mcq',
            prompt: 'SEB Test Q?',
            choices: [{ key: 'A', text: 'Yes' }, { key: 'B', text: 'No' }],
            correctKey: 'A'
        });
        qId = qRes.data.id;

        // Create Exam with sebRequired=true
        const examRes = await instructorClient.post('/exams', {
            courseId,
            title: 'SEB Required Exam',
            sebRequired: true
        });
        examId = examRes.data.id;

        // Add question and publish
        await instructorClient.post(`/exams/${examId}/questions`, { qbankQuestionId: qId, points: 10 });
        await instructorClient.patch(`/exams/${examId}`, { status: 'published' });
        console.log('   ✓ SEB Exam Created & Published');

        // 3. Student: Try Start WITHOUT SEB -> Expect 403
        console.log('\n3. Student: Start without SEB...');
        await studentClient.post('/auth/dev-login', { email: 'seb_stu@test.com' });

        try {
            await studentClient.post(`/exams/${examId}/start`);
            throw new Error('Should have been blocked');
        } catch (err) {
            if (err.response?.status === 403 && err.response.data.error.includes('SEB')) {
                console.log('   ✓ Blocked: 403 SEB Required');
            } else {
                throw new Error('Unexpected error: ' + (err.response?.data?.error || err.message));
            }
        }

        // 4. Student: Start WITH SEB Header -> Expect 200
        console.log('\n4. Student: Start with SEB header...');
        await sebClient.post('/auth/dev-login', { email: 'seb_stu@test.com' });

        const startRes = await sebClient.post(`/exams/${examId}/start`);
        if (startRes.status !== 200 && startRes.status !== 201) throw new Error('Start failed');
        console.log('   ✓ Started with SEB');

        // 5. Student: Take without SEB -> 403
        console.log('\n5. Student: Take without SEB...');
        try {
            await studentClient.get(`/exams/${examId}/take`);
            throw new Error('Should have been blocked');
        } catch (err) {
            if (err.response?.status === 403) {
                console.log('   ✓ Blocked: 403 SEB Required');
            } else {
                throw err;
            }
        }

        // 6. Student: Take with SEB -> 200
        console.log('\n6. Student: Take with SEB...');
        const takeRes = await sebClient.get(`/exams/${examId}/take`);
        if (!takeRes.data.questions) throw new Error('No questions returned');
        console.log('   ✓ Take successful');

        // 7. Student: Submit without SEB -> 403
        console.log('\n7. Student: Submit without SEB...');
        try {
            await studentClient.post(`/exams/${examId}/submit`, { answers: { [qId]: 'A' } });
            throw new Error('Should have been blocked');
        } catch (err) {
            if (err.response?.status === 403) {
                console.log('   ✓ Blocked: 403 SEB Required');
            } else {
                throw err;
            }
        }

        // 8. Student: Submit with SEB -> 200
        console.log('\n8. Student: Submit with SEB...');
        const submitRes = await sebClient.post(`/exams/${examId}/submit`, { answers: { [qId]: 'A' } });
        if (submitRes.data.score !== 10) throw new Error('Score mismatch');
        console.log('   ✓ Submitted with SEB (Score: 10/10)');

        // 9. Cleanup
        if (!process.argv.includes('--no-cleanup')) {
            console.log('\n9. Cleanup...');
            await adminClient.delete(`/courses/${courseId}`);
            console.log('   ✓ Cleanup Done');
        }

        console.log('\n=== ALL TESTS PASSED ===');
        process.exit(0);

    } catch (err) {
        console.error('\nFAILED:', err.response ? err.response.data : err.message);
        if (courseId && !process.argv.includes('--no-cleanup')) {
            try { await adminClient.delete(`/courses/${courseId}`); } catch (e) { }
        }
        process.exit(1);
    }
}

run();
