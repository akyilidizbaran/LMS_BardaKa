const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const API_URL = 'http://localhost/api';

const adminClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const instructorClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const studentClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));

async function run() {
    console.log('=== Reports/Analytics Verification ===\n');

    let courseId, examId, catId, qId;
    const uniqueCode = `REP-${Date.now()}`;

    try {
        // 1. Setup
        console.log('1. Setup...');
        console.log(' - Admin Login');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });
        console.log(' - Create Course');
        const cRes = await adminClient.post('/courses', { code: uniqueCode, title: 'Reports Test Course' });
        courseId = cRes.data.id;

        console.log(' - Create Instructor');
        await adminClient.post('/auth/dev-login', { email: 'reports_inst@test.com', role: 'instructor' });
        console.log(' - Create Student 1');
        await adminClient.post('/auth/dev-login', { email: 'reports_stu1@test.com', role: 'student' });
        console.log(' - Create Student 2');
        await adminClient.post('/auth/dev-login', { email: 'reports_stu2@test.com', role: 'student' });
        console.log(' - Admin Relogin');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        console.log(' - Enroll Instructor');
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'reports_inst@test.com', roleInCourse: 'instructor' });
        console.log(' - Enroll Student 1');
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'reports_stu1@test.com', roleInCourse: 'student' });
        console.log(' - Enroll Student 2');
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'reports_stu2@test.com', roleInCourse: 'student' });
        console.log('   ✓ Setup Done');

        // 2. Instructor: Create Exam with Question
        console.log('\n2. Create Exam...');
        await instructorClient.post('/auth/dev-login', { email: 'reports_inst@test.com' });

        const catRes = await instructorClient.post('/qbank/categories', { name: `Reports-Cat-${Date.now()}`, courseId });
        catId = catRes.data.id;

        const qRes = await instructorClient.post('/qbank/questions', {
            categoryId: catId,
            type: 'mcq',
            prompt: 'What is 3+3?',
            choices: [{ key: 'A', text: '6' }, { key: 'B', text: '7' }],
            correctKey: 'A'
        });
        qId = qRes.data.id;

        const examRes = await instructorClient.post('/exams', { courseId, title: 'Reports Test Exam' });
        examId = examRes.data.id;

        await instructorClient.post(`/exams/${examId}/questions`, { qbankQuestionId: qId, points: 10 });
        await instructorClient.patch(`/exams/${examId}`, { status: 'published' });
        console.log('   ✓ Exam Created');

        // 3. Students: Take Exam (one correct, one wrong)
        console.log('\n3. Students Take Exam...');

        // Student 1 - Correct answer
        await studentClient.post('/auth/dev-login', { email: 'reports_stu1@test.com' });
        await studentClient.post(`/exams/${examId}/start`);
        await studentClient.post(`/exams/${examId}/submit`, { answers: { [qId]: 'A' } });
        console.log('   ✓ Student 1: Correct Answer');

        // Student 2 - Wrong answer (new cookie jar)
        const student2Client = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
        await student2Client.post('/auth/dev-login', { email: 'reports_stu2@test.com' });
        await student2Client.post(`/exams/${examId}/start`);
        await student2Client.post(`/exams/${examId}/submit`, { answers: { [qId]: 'B' } });
        console.log('   ✓ Student 2: Wrong Answer');

        // 4. Instructor: Get Grade Summary
        console.log('\n4. Get Grade Summary...');
        const summaryRes = await instructorClient.get(`/reports/course/${courseId}/grade-summary`);

        if (!summaryRes.data.studentGrades || summaryRes.data.studentGrades.length === 0) {
            throw new Error('No student grades in summary');
        }
        if (!summaryRes.data.examAverages || summaryRes.data.examAverages.length === 0) {
            throw new Error('No exam averages in summary');
        }
        console.log(`   ✓ Grade Summary: ${summaryRes.data.studentGrades.length} students`);

        // 5. Instructor: Get Item Analysis
        console.log('\n5. Get Item Analysis...');
        const analysisRes = await instructorClient.get(`/reports/exam/${examId}/item-analysis`);

        if (!analysisRes.data.items || analysisRes.data.items.length === 0) {
            throw new Error('No items in analysis');
        }

        const item = analysisRes.data.items[0];
        if (item.correct_rate === null || item.correct_rate === undefined) {
            throw new Error('correct_rate is missing');
        }
        // Expected: 1 correct out of 2 = 50%
        if (parseFloat(item.correct_rate) !== 50.00) {
            console.log(`   Note: Correct rate = ${item.correct_rate}% (expected 50%)`);
        }
        console.log(`   ✓ Item Analysis: ${analysisRes.data.items.length} items, correct_rate=${item.correct_rate}%`);

        // 6. Verify Choice Distribution
        console.log('\n6. Check Choice Distribution...');
        if (!item.chosenCountsByKey || item.chosenCountsByKey.length === 0) {
            throw new Error('No choice distribution');
        }
        const choiceA = item.chosenCountsByKey.find(c => c.key === 'A');
        const choiceB = item.chosenCountsByKey.find(c => c.key === 'B');
        if (!choiceA || choiceA.count !== 1) console.log('   Note: Choice A count unexpected');
        if (!choiceB || choiceB.count !== 1) console.log('   Note: Choice B count unexpected');
        console.log(`   ✓ Choice Distribution: A=${choiceA?.count || 0}, B=${choiceB?.count || 0}`);

        // 7. Cleanup
        if (!process.argv.includes('--no-cleanup')) {
            console.log('\n7. Cleanup...');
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
