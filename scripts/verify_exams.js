const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const BASE_URL = 'http://localhost/api';

// Clients for different roles
const adminClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: BASE_URL }));
const instructorClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: BASE_URL }));
const studentClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: BASE_URL }));

let courseId, examId, qId;
let instructorUser, studentUser;

async function run() {
    console.log('=== Exam Management Verification ===\n');

    try {
        // 1. Admin Setup
        console.log('1. Admin Setup (Login + Create Course + Users)...');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        // Create Course with Unique Code
        const uniqueCode = `EXAM-${Date.now()}`;
        console.log('   -> Creating Course...');
        const courseRes = await adminClient.post('/courses', { code: uniqueCode, title: 'Exam Verification Course' });
        courseId = courseRes.data.id;
        console.log('   -> Course Created');

        // Create Instructor
        console.log('   -> Creating Instructor Info...');
        const instRes = await adminClient.post('/auth/dev-login', { email: 'exam_inst@test.com', role: 'instructor' });
        instructorUser = instRes.data.user;

        // Create Student
        console.log('   -> Creating Student Info...');
        const stuRes = await adminClient.post('/auth/dev-login', { email: 'exam_stu@test.com', role: 'student' });
        studentUser = stuRes.data.user;

        // Re-login as Admin to restore session
        console.log('   -> Restoring Admin Session...');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        // Enrollments
        console.log('   -> Enrolling Instructor...');
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'exam_inst@test.com', roleInCourse: 'instructor' });
        console.log('   -> Enrolling Student...');
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'exam_stu@test.com', roleInCourse: 'student' });

        // Create QBank Category/Question (as Prerequisite)
        const catRes = await adminClient.post('/qbank/categories', { name: `Exam Cat ${Date.now()}` });
        const catId = catRes.data.id;
        const qRes = await adminClient.post('/qbank/questions', {
            prompt: 'Verify Exam Q1',
            choices: [
                { key: 'a', text: 'Option A' },
                { key: 'b', text: 'Option B' }
            ],
            correctKey: 'a',
            category_id: catId
        });
        qId = qRes.data.id;
        console.log('   ✓ Setup Compelte');

        // 2. Instructor: Create Exam
        console.log('\n2. Instructor: Create Exam (Draft)...');
        await instructorClient.post('/auth/dev-login', { email: 'exam_inst@test.com' });
        const examRes = await instructorClient.post('/exams', {
            courseId,
            title: 'Midterm Exam',
            description: 'Testing',
            timeLimitMinutes: 90
        });
        examId = examRes.data.id;
        if (examRes.data.status !== 'draft') throw new Error('Exam should be draft');
        console.log('   ✓ Exam Created (Draft)');

        // 3. Student: Try Access Draft (Should Fail)
        console.log('\n3. Student: Try Access Draft...');
        await studentClient.post('/auth/dev-login', { email: 'exam_stu@test.com' });
        try {
            await studentClient.get(`/exams/${examId}`);
            throw new Error('Student accessed draft exam!');
        } catch (err) {
            if (err.response && err.response.status === 403) {
                console.log('   ✓ Access Denied (Expected 403)');
            } else {
                throw err;
            }
        }

        // 4. Instructor: Add Question
        console.log('\n4. Instructor: Add Question...');
        await instructorClient.post(`/exams/${examId}/questions`, {
            qbankQuestionId: qId,
            points: 5,
            position: 1
        });
        const qList = await instructorClient.get(`/exams/${examId}/questions`);
        if (qList.data.length !== 1 || qList.data[0].points != 5) throw new Error('Question link failed');
        console.log('   ✓ Question Added');

        // 5. Instructor: Publish Exam
        console.log('\n5. Instructor: Publish Exam...');
        await instructorClient.patch(`/exams/${examId}`, { status: 'published' });
        console.log('   ✓ Exam Published');

        // 6. Student: Access Published Exam
        console.log('\n6. Student: Access Published Exam...');
        const stuExam = await studentClient.get(`/exams/${examId}`);
        if (stuExam.data.title !== 'Midterm Exam') throw new Error('Failed to fetch exam details');

        const stuQuestions = await studentClient.get(`/exams/${examId}/questions`);
        if (stuQuestions.data.length !== 1) throw new Error('Student cannot see questions');
        // 7. Cleanup
        if (process.argv.includes('--no-cleanup')) {
            console.log('\n7. Cleanup Skipped (--no-cleanup)');
        } else {
            console.log('\n7. Cleanup...');
            try {
                if (courseId) await adminClient.delete(`/courses/${courseId}`);
                console.log('   ✓ Course Cleaned Up');
            } catch (err) {
                if (err.response && err.response.status === 404) {
                    console.log('   ✓ Course Cleaned Up (Already Gone)');
                } else {
                    console.warn('   ! Cleanup failed:', err.message);
                }
            }
            if (instructorUser) await adminClient.delete(`/users/${instructorUser.id}`);
            if (studentUser) await adminClient.delete(`/users/${studentUser.id}`);
            if (catId) await adminClient.delete(`/qbank/categories/${catId}`);
            console.log('   ✓ Cleanup Done');
        }

        console.log('\n=== ALL TESTS PASSED ===');
        process.exit(0);

    } catch (err) {
        console.error('\nFAILED:', err.response ? err.response.data : err.message);
        // Cleanup on failure
        if (courseId) await adminClient.delete(`/courses/${courseId}`);
        process.exit(1);
    }
}

run();
