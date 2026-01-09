const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const API_URL = 'http://localhost/api';

const adminClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const instructorClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const studentClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));

async function run() {
    console.log('=== Exam Results (Instructor View) Verification ===\n');

    let courseId, examId, catId, qId, attemptId;
    const uniqueCode = `RES-${Date.now()}`;

    try {
        // 1. Setup
        console.log('1. Setup...');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });
        console.log('   -> Admin login OK');

        const cRes = await adminClient.post('/courses', { code: uniqueCode, title: 'Exam Results Test' });
        courseId = cRes.data.id;
        console.log('   -> Course created:', courseId);

        await adminClient.post('/auth/dev-login', { email: 'results_inst@test.com', role: 'instructor' });
        console.log('   -> Instructor created');
        await adminClient.post('/auth/dev-login', { email: 'results_stu@test.com', role: 'student' });
        console.log('   -> Student created');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });
        console.log('   -> Admin re-login');

        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'results_inst@test.com', roleInCourse: 'instructor' });
        console.log('   -> Instructor enrolled');
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'results_stu@test.com', roleInCourse: 'student' });
        console.log('   -> Student enrolled');
        console.log('   ✓ Setup Done');

        // 2. Instructor: Create Exam with Question
        console.log('\n2. Instructor: Create Exam...');
        await instructorClient.post('/auth/dev-login', { email: 'results_inst@test.com' });

        const catRes = await instructorClient.post('/qbank/categories', { name: `Results-Cat-${Date.now()}`, courseId });
        catId = catRes.data.id;

        const qRes = await instructorClient.post('/qbank/questions', {
            categoryId: catId,
            type: 'mcq',
            prompt: 'What is 2+2?',
            choices: [{ key: 'A', text: '3' }, { key: 'B', text: '4' }],
            correctKey: 'B'
        });
        qId = qRes.data.id;

        const examRes = await instructorClient.post('/exams', { courseId, title: 'Results Test Exam' });
        examId = examRes.data.id;

        await instructorClient.post(`/exams/${examId}/questions`, { qbankQuestionId: qId, points: 5 });
        await instructorClient.patch(`/exams/${examId}`, { status: 'published' });
        console.log('   ✓ Exam Created & Published');

        // 3. Student: Take Exam
        console.log('\n3. Student: Take Exam...');
        await studentClient.post('/auth/dev-login', { email: 'results_stu@test.com' });

        const startRes = await studentClient.post(`/exams/${examId}/start`);
        attemptId = startRes.data.id;

        await studentClient.post(`/exams/${examId}/submit`, { answers: { [qId]: 'B' } });
        console.log('   ✓ Exam Submitted (Correct Answer)');

        // 4. Instructor: List Attempts
        console.log('\n4. Instructor: List Attempts...');
        const attemptsRes = await instructorClient.get(`/exams/${examId}/attempts`);

        if (attemptsRes.data.length === 0) throw new Error('No attempts found');
        const att = attemptsRes.data[0];
        if (parseFloat(att.score) !== 5) throw new Error(`Score mismatch: ${att.score}`);
        console.log(`   ✓ Attempts Listed (${attemptsRes.data.length} found, score: ${att.score})`);

        // 5. Instructor: View Attempt Detail
        console.log('\n5. Instructor: View Attempt Detail...');
        const detailRes = await instructorClient.get(`/exams/${examId}/attempts/${attemptId}`);

        if (!detailRes.data.attempt) throw new Error('No attempt in response');
        if (!detailRes.data.answers || detailRes.data.answers.length === 0) throw new Error('No answers');

        const ans = detailRes.data.answers[0];
        if (ans.selectedKey !== 'B') throw new Error('Selected key mismatch');
        if (!ans.isCorrect) throw new Error('Should be correct');
        console.log('   ✓ Attempt Detail Retrieved');

        // 6. Verify Student Cannot List Others' Attempts
        console.log('\n6. Student: Cannot List All Attempts...');
        try {
            await studentClient.get(`/exams/${examId}/attempts`);
            throw new Error('Should be forbidden');
        } catch (err) {
            if (err.response?.status === 403) {
                console.log('   ✓ Correctly Blocked (403)');
            } else {
                throw err;
            }
        }

        // 7. Verify Gradebook Updated
        console.log('\n7. Verify Gradebook...');
        const gradesRes = await studentClient.get(`/grades?courseId=${courseId}`);
        const examGrade = gradesRes.data.find(g => g.source_type === 'exam' && g.source_id === examId);
        if (!examGrade) throw new Error('Exam grade not in gradebook');
        if (examGrade.score !== 5) throw new Error('Gradebook score mismatch');
        console.log('   ✓ Gradebook Updated');

        // 8. Cleanup
        if (!process.argv.includes('--no-cleanup')) {
            console.log('\n8. Cleanup...');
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
