const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');
const FormData = require('form-data');

const API_URL = 'http://localhost/api';

// Clients
const adminClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const instructorClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const studentClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));

async function run() {
    console.log('=== Assignment Submission Verification ===\n');

    let courseId, assignmentId, submissionId, instructorUser, studentUser, catId;
    const uniqueCode = `ASSIGN-${Date.now()}`;

    try {
        // 1. Setup
        console.log('1. Setup...');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        const cRes = await adminClient.post('/courses', { code: uniqueCode, title: 'Assignment Submission Course' });
        courseId = cRes.data.id;

        const iRes = await adminClient.post('/auth/dev-login', { email: 'assign_inst@test.com', role: 'instructor' });
        instructorUser = iRes.data.user;
        const sRes = await adminClient.post('/auth/dev-login', { email: 'assign_stu@test.com', role: 'student' });
        studentUser = sRes.data.user;

        // Restore Admin
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'assign_inst@test.com', roleInCourse: 'instructor' });
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'assign_stu@test.com', roleInCourse: 'student' });
        console.log('   ✓ Setup Done');

        // 2. Instructor: Create Assignment
        console.log('\n2. Instructor: Create Assignment...');
        await instructorClient.post('/auth/dev-login', { email: 'assign_inst@test.com' });
        const assRes = await instructorClient.post(`/assignments/course/${uniqueCode}`, {
            title: 'Final Project',
            description: 'Submit your project files'
        });
        assignmentId = assRes.data.id;
        console.log('   ✓ Assignment Created');

        // 3. Student: Submit File
        console.log('\n3. Student: Submit File...');
        await studentClient.post('/auth/dev-login', { email: 'assign_stu@test.com' });

        // 3a. Get presign URL
        const presignRes = await studentClient.post(`/assignments/${assignmentId}/submissions/presign`, {
            fileName: 'test_submission.txt',
            fileType: 'text/plain'
        });
        const { objectKey, uploadUrl } = presignRes.data;

        // 3b. Upload to MinIO
        const fileContent = Buffer.from('This is my submission content for verification.');
        await axios.put(uploadUrl, fileContent, {
            headers: { 'Content-Type': 'text/plain' }
        });

        // 3c. Confirm submission
        const submitRes = await studentClient.post(`/assignments/${assignmentId}/submissions`, {
            fileKey: objectKey,
            originalName: 'test_submission.txt',
            mimeType: 'text/plain',
            size: fileContent.length
        });
        submissionId = submitRes.data.id;
        console.log('   ✓ File Submitted');

        // 4. Student: Check own submission
        console.log('\n4. Student: Check Submission...');
        const mySubRes = await studentClient.get(`/assignments/${assignmentId}/submissions/me`);
        if (!mySubRes.data || mySubRes.data.id !== submissionId) {
            throw new Error('Student cannot view own submission');
        }
        console.log('   ✓ Own Submission Found');

        // 5. Instructor: List Submissions
        console.log('\n5. Instructor: List Submissions...');
        const listRes = await instructorClient.get(`/assignments/${assignmentId}/submissions`);
        if (listRes.data.length === 0) throw new Error('No submissions found');
        if (listRes.data[0].id !== submissionId) throw new Error('Submission ID mismatch');
        console.log('   ✓ Submissions Listed');

        // 6. Instructor: Grade Submission
        console.log('\n6. Instructor: Grade Submission...');
        const gradeRes = await instructorClient.post(`/assignments/submissions/${submissionId}/grade`, {
            grade: 8,
            maxScore: 10,
            feedback: 'Good work!'
        });
        if (gradeRes.data.grade != 8) throw new Error('Grade not saved');
        console.log('   ✓ Submission Graded (8/10)');

        // 7. Student: Check Gradebook
        console.log('\n7. Student: Verify Gradebook...');
        const gradesRes = await studentClient.get(`/grades?courseId=${courseId}`);
        const assignmentGrade = gradesRes.data.find(g => g.source_type === 'assignment' && g.source_id === assignmentId);
        if (!assignmentGrade) throw new Error('Grade not found in gradebook');
        if (assignmentGrade.score != 8) throw new Error(`Gradebook score mismatch: ${assignmentGrade.score}`);
        console.log('   ✓ Gradebook Updated');

        // 8. Cleanup
        if (!process.argv.includes('--no-cleanup')) {
            console.log('\n8. Cleanup...');
            await adminClient.delete(`/courses/${courseId}`);
            await adminClient.delete(`/users/${instructorUser.id}`);
            await adminClient.delete(`/users/${studentUser.id}`);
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
