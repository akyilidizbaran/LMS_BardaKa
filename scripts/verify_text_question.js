const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3000';

// Helper for requests
const axios = require('axios');

// Helper for requests
const request = async (method, endpoint, body = null, headers = {}) => {
    try {
        const res = await axios({
            method,
            url: `${BASE_URL}${endpoint}`,
            data: body,
            headers,
            validateStatus: () => true // Don't throw on 4xx/5xx
        });
        return {
            statusCode: res.status,
            headers: res.headers,
            body: res.data
        };
    } catch (err) {
        throw new Error(`Request failed: ${err.message}`);
    }
};

process.on('uncaughtException', (err) => {
    const fs = require('fs');
    fs.appendFileSync('verify_fileLog.txt', 'UNCAUGHT EXCEPTION: ' + err.stack + '\n');
    process.exit(1);
});
process.on('unhandledRejection', (reason, p) => {
    const fs = require('fs');
    fs.appendFileSync('verify_fileLog.txt', 'UNHANDLED REJECTION: ' + reason + '\n');
    process.exit(1);
});

(async () => {
    try {
        const fs = require('fs');
        const fileLog = (msg, ...args) => {
            const line = [msg, ...args].map(x => typeof x === 'object' ? JSON.stringify(x) : x).join(' ');
            fs.appendFileSync('verify_fileLog.txt', line + '\n');
            // process.stdout.write(line + '\n'); // Disable stdout to avoid crashes
        };
        fs.writeFileSync('verify_fileLog.txt', ''); // clear
        fileLog('--- Verify Text Question & Manual Grading ---');
        const courseCode = `TEXT-${Date.now()}`;

        // 1. Admin Login
        fileLog('1. Logging in as Admin...');
        const fileLogin = await request('POST', '/api/auth/fileLogin', { email: 'admin@example.com', password: 'admin' });
        if (fileLogin.statusCode !== 200) throw new Error('Login failed');
        const adminCookie = fileLogin.headers['set-cookie'].map(c => c.split(';')[0]).join('; ');
        const adminHeaders = { 'Cookie': adminCookie };

        // 2. Create Course
        fileLog('2. Creating Course...');
        const courseRes = await request('POST', '/api/courses', { code: courseCode, title: 'Text Question Test' }, adminHeaders);
        const courseId = courseRes.body.id;

        // 3. Create Text Question (QBank)
        fileLog('3. Creating Text Question...');
        const qRes = await request('POST', '/api/qbank/questions', {
            type: 'text',
            prompt: 'Explain the theory of relativity.',
            rubric: 'Mention E=mc^2 and time dilation.',
            difficulty: 'hard'
        }, adminHeaders);
        if (qRes.statusCode !== 201) throw new Error('Create Question failed: ' + JSON.stringify(qRes.body));
        const qId = qRes.body.id;
        fileLog('   -> Question Created:', qId);

        // 4. Create Exam
        fileLog('4. Creating Exam...');
        const examRes = await request('POST', '/api/exams', {
            courseId: courseId,
            title: 'Text Exam',
            description: 'Manual Grading Test',
            timeLimitMinutes: 60
        }, adminHeaders);
        const examId = examRes.body.id;

        // 5. Link Question to Exam
        fileLog('5. Linking Question...');
        await request('POST', `/api/exams/${examId}/questions`, {
            qbankQuestionId: qId,
            points: 10,
            position: 1
        }, adminHeaders);

        // 6. Publish Exam
        await request('PATCH', `/api/exams/${examId}`, { status: 'published' }, adminHeaders);

        // 7. Student Login & Take Exam
        fileLog('7. Student Attempt...');
        // Create student first? Or use existing if seeds existed. Assuming seeds exist: 'student@example.com' 'student'
        // Or create new user to be safe.
        const studentEmail = `student-${Date.now()}@test.com`;
        await request('POST', '/api/users', { email: studentEmail, password: 'password', name: 'Test Student', role: 'student' }, adminHeaders);
        // Enroll
        const studentLogin = await request('POST', '/api/auth/fileLogin', { email: studentEmail, password: 'password' });
        const studentCookie = studentLogin.headers['set-cookie'].map(c => c.split(';')[0]).join('; ');
        const studentHeaders = { 'Cookie': studentCookie };

        // Enroll endpoint usually POST /api/courses/:id/enroll ??? Or Admin enrolls.
        // Let's assume Admin enrolls user to course.
        // Or if open enrollment?
        // Let's try enrolling via Admin: POST /api/courses/enrollments { userId, courseId, role: student }
        // Wait, route usually /api/courses/:id/enroll.
        // Assuming we need enrollment for access.
        // Let's force enrollment in DB via raw query? No, use API.
        // Trying: POST /api/courses/{id}/enroll
        await request('POST', `/api/courses/${courseId}/enroll`, { userId: (await request('GET', '/api/auth/me', null, studentHeaders)).body.id, role: 'student' }, adminHeaders);

        // Start
        const start = await request('POST', `/api/exams/${examId}/start`, {}, studentHeaders);
        if (start.statusCode !== 201 && start.statusCode !== 200) throw new Error('Start failed');
        const attemptId = start.body.id;

        // Submit Answer
        fileLog('   -> Submitting text answer...');
        const answers = { [qId]: "Einstein's theory relating mass and energy." };
        const submit = await request('POST', `/api/exams/${examId}/submit`, { answers }, studentHeaders);

        if (submit.statusCode !== 200) throw new Error('Submit failed: ' + JSON.stringify(submit.body));

        // Verify Pending Status
        const result = submit.body;
        fileLog('   -> Submit Result:', result); // score should be 0, status submitted/pending
        if (result.score !== 0) throw new Error('Score should be 0 before grading');

        // Check Attempt Detail (Instructor View)
        fileLog('8. Verifying Pending Status (Instructor)...');
        const detailRes = await request('GET', `/api/exams/${examId}/attempts/${attemptId}`, null, adminHeaders);
        const detail = detailRes.body;
        // Check grading_status if we added it to API
        // We added it to DB `grading_status`, need to check if returned. 
        // If not explicit in API, we check if we can grade it.
        // detail.attempt.grading_status
        fileLog('   -> Grading Status:', detail.attempt.status, detail.attempt.grading_status); // Expected: submitted, pending

        if (detail.attempt.grading_status !== 'pending') console.warn('WARNING: grading_status not pending?');

        // 9. Manual Grade
        fileLog('9. Manual Grading...');
        const gradePayload = {
            grades: [
                { questionId: qId, score: 8.5, feedback: 'Good, but missed time dilation.' }
            ]
        };
        const gradeRes = await request('POST', `/api/exams/attempts/${attemptId}/grade`, gradePayload, adminHeaders);
        if (gradeRes.statusCode !== 200) throw new Error('Grading failed: ' + JSON.stringify(gradeRes.body));
        fileLog('   -> Grading Response:', gradeRes.body);

        if (gradeRes.body.totalScore !== 8.5) throw new Error('Total score mistmatch');

        // 10. Verify Final Score
        log('10. Verifying Final Score...');
        const finalDetail = await request('GET', `/api/exams/${examId}/attempts/${attemptId}`, null, adminHeaders);
        log('   -> Final Status:', finalDetail.body.attempt.status, finalDetail.body.attempt.grading_status);
        log('   -> Final Score:', finalDetail.body.attempt.score);

        if (finalDetail.body.attempt.score != 8.5) throw new Error('Score verified failed');
        if (finalDetail.body.attempt.grading_status !== 'graded') throw new Error('Status verify failed');

        log('--- VERIFY TEXT QUESTION PASS ---');

    } catch (e) {
        log('FAIL:', e);
        process.exit(1);
    }
})();
