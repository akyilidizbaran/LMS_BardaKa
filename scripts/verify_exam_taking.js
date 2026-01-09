const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const BASE_URL = 'http://localhost:3000/api'; // Use Backend Port for direct API access or 80 for Caddy. 
// Using 80 as standard flow via proxy.
const API_URL = 'http://localhost/api';

// Clients
const adminClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const instructorClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const studentClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));

async function run() {
    console.log('=== Student Exam Taking Verification ===\n');

    let courseId, examId, qId, qId2, catId;
    let instructorUser, studentUser;

    try {
        // 1. Setup (Admin)
        console.log('1. Setup...');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        const uniqueCode = `TAKE-${Date.now()}`;
        const cRes = await adminClient.post('/courses', { code: uniqueCode, title: 'Exam Taking Course' });
        courseId = cRes.data.id;

        const iRes = await adminClient.post('/auth/dev-login', { email: 'take_inst@test.com', role: 'instructor' });
        instructorUser = iRes.data.user;
        const sRes = await adminClient.post('/auth/dev-login', { email: 'take_stu@test.com', role: 'student' });
        studentUser = sRes.data.user;

        // Restore Admin
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'take_inst@test.com', roleInCourse: 'instructor' });
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'take_stu@test.com', roleInCourse: 'student' });

        const catRes = await adminClient.post('/qbank/categories', { name: `Take Cat ${Date.now()}` });
        catId = catRes.data.id;

        // Q1: Correct is A (5 points)
        const q1Res = await adminClient.post('/qbank/questions', {
            prompt: 'Q1', choices: [{ key: 'a', text: 'A' }, { key: 'b', text: 'B' }], correctKey: 'a', category_id: catId
        });
        qId = q1Res.data.id;

        // Q2: Correct is B (10 points)
        const q2Res = await adminClient.post('/qbank/questions', {
            prompt: 'Q2', choices: [{ key: 'a', text: 'A' }, { key: 'b', text: 'B' }], correctKey: 'b', category_id: catId
        });
        qId2 = q2Res.data.id;
        console.log('   ✓ Setup Done');

        // 2. Instructor Create Exam
        console.log('\n2. Instructor: Create & Publish Exam...');
        await instructorClient.post('/auth/dev-login', { email: 'take_inst@test.com' });
        const exRes = await instructorClient.post('/exams', { courseId, title: 'Final Exam', timeLimitMinutes: 60 });
        examId = exRes.data.id;

        await instructorClient.post(`/exams/${examId}/questions`, { qbankQuestionId: qId, points: 5, position: 0 });
        await instructorClient.post(`/exams/${examId}/questions`, { qbankQuestionId: qId2, points: 10, position: 1 });

        await instructorClient.patch(`/exams/${examId}`, { status: 'published' });
        console.log('   ✓ Exam Published');

        // 3. Student Take Exam
        console.log('\n3. Student: Start Attempt...');
        await studentClient.post('/auth/dev-login', { email: 'take_stu@test.com' });

        const startRes = await studentClient.post(`/exams/${examId}/start`);
        const attemptId = startRes.data.id;
        if (!attemptId) throw new Error('Attempt ID missing');
        console.log('   ✓ Attempt Started');

        console.log('\n4. Student: Get Questions...');
        const takeRes = await studentClient.get(`/exams/${examId}/take`);
        if (takeRes.data.questions.length !== 2) throw new Error('Questions missing in take view');
        if (takeRes.data.questions[0].choices_json.length !== 2) throw new Error('Choices missing');
        console.log('   ✓ Questions Received');

        console.log('\n5. Student: Submit Answers...');
        // Answer Q1 Correct (A), Q2 Correct (B) -> Total 15
        const answerPayload = {
            answers: {
                [qId]: 'a',
                [qId2]: 'b'
            }
        };
        const submitRes = await studentClient.post(`/exams/${examId}/submit`, answerPayload);
        if (submitRes.data.score != 15) throw new Error(`Expected score 15, got ${submitRes.data.score}`);
        console.log('   ✓ Exam Submitted (Score 15/15)');

        // 6. Verify Result Endpoint
        console.log('\n6. Verify Result Endpoint...');
        const resRes = await studentClient.get(`/exams/${examId}/result`);
        if (resRes.data.score != 15) throw new Error('Result score mismatch');
        if (resRes.data.status !== 'submitted') throw new Error('Status not submitted');
        console.log('   ✓ Result Verified');

        // 7. Verify Gradebook
        console.log('\n7. Verify Gradebook Integration...');
        // Student check
        const gradesRes = await studentClient.get('/grades/me'); // Assuming endpoint exists or filter /grades
        // Or check /grades?courseId=...
        const gradesRes2 = await studentClient.get(`/grades?courseId=${courseId}`);
        const grade = gradesRes2.data.find(g => g.source_id === examId && g.source_type === 'exam');
        if (!grade) throw new Error('Grade not found in gradebook');
        if (grade.score != 15) throw new Error('Gradebook score mismatch');
        console.log('   ✓ Gradebook Updated');

        // 8. Cleanup
        if (!process.argv.includes('--no-cleanup')) {
            console.log('\n8. Cleanup...');
            await adminClient.delete(`/courses/${courseId}`); // Should cascade delete exams -> attempts -> grades
            await adminClient.delete(`/users/${instructorUser.id}`);
            await adminClient.delete(`/users/${studentUser.id}`);
            await adminClient.delete(`/qbank/categories/${catId}`);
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
