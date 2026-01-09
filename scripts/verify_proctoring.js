const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const API_URL = 'http://localhost/api';

const adminClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const instructorClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));
const studentClient = wrapper(axios.create({ jar: new CookieJar(), withCredentials: true, baseURL: API_URL }));

async function run() {
    console.log('=== Proctoring Verification ===\n');

    let courseId, examId, catId, qId, attemptId, sessionId;
    const uniqueCode = `PROC-${Date.now()}`;

    try {
        // 1. Setup
        console.log('1. Setup...');
        console.log('   - Admin login...');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });
        console.log('   - Creating course...');
        const cRes = await adminClient.post('/courses', { code: uniqueCode, title: 'Proctoring Test Course' });
        courseId = cRes.data.id;
        console.log('   - Course created:', courseId);

        console.log('   - Creating instructor...');
        await adminClient.post('/auth/dev-login', { email: 'proctor_inst@test.com', role: 'instructor' });
        console.log('   - Creating student...');
        await adminClient.post('/auth/dev-login', { email: 'proctor_stu@test.com', role: 'student' });
        console.log('   - Re-login admin...');
        await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

        console.log('   - Enrolling instructor...');
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'proctor_inst@test.com', roleInCourse: 'instructor' });
        console.log('   - Enrolling student...');
        await adminClient.post(`/courses/${courseId}/enroll`, { email: 'proctor_stu@test.com', roleInCourse: 'student' });
        console.log('   ✓ Setup Done');

        // 2. Instructor: Create Proctoring-Required Exam
        console.log('\n2. Create Proctoring-Required Exam...');
        await instructorClient.post('/auth/dev-login', { email: 'proctor_inst@test.com' });

        const catRes = await instructorClient.post('/qbank/categories', { name: `Proctor-Cat-${Date.now()}`, courseId });
        catId = catRes.data.id;

        const qRes = await instructorClient.post('/qbank/questions', {
            categoryId: catId,
            type: 'mcq',
            prompt: 'What is 5+5?',
            choices: [{ key: 'A', text: '10' }, { key: 'B', text: '11' }],
            correctKey: 'A'
        });
        qId = qRes.data.id;

        const examRes = await instructorClient.post('/exams', {
            courseId,
            title: 'Proctoring Required Exam',
            proctoringRequired: true
        });
        examId = examRes.data.id;

        await instructorClient.post(`/exams/${examId}/questions`, { qbankQuestionId: qId, points: 10 });
        await instructorClient.patch(`/exams/${examId}`, { status: 'published' });
        console.log('   ✓ Exam Created (proctoringRequired=true)');

        // 3. Student: Start Exam
        console.log('\n3. Student: Start Exam...');
        await studentClient.post('/auth/dev-login', { email: 'proctor_stu@test.com' });
        const startRes = await studentClient.post(`/exams/${examId}/start`);
        attemptId = startRes.data.id;
        console.log('   ✓ Exam Started');

        // 4. Student: Start Proctoring Session
        console.log('\n4. Start Proctoring Session...');
        const sessionRes = await studentClient.post(`/proctoring/exams/${examId}/start`);
        sessionId = sessionRes.data.id;
        if (!sessionId) throw new Error('No session ID returned');
        console.log(`   ✓ Session Started: ${sessionId}`);

        // 5. Student: Send Heartbeat
        console.log('\n5. Send Heartbeat...');
        const hbRes = await studentClient.post(`/proctoring/${sessionId}/heartbeat`);
        if (!hbRes.data.ok) throw new Error('Heartbeat failed');
        console.log('   ✓ Heartbeat OK');

        // 6. Student: Send Focus Event
        console.log('\n6. Send Focus Event...');
        const focusRes = await studentClient.post(`/proctoring/${sessionId}/focus`, { state: 'blur' });
        if (!focusRes.data.ok) throw new Error('Focus event failed');
        console.log('   ✓ Focus Event OK');

        // 7. Student: Get Presign for Snapshot (skip actual upload)
        console.log('\n7. Get Snapshot Presign...');
        const presignRes = await studentClient.post(`/proctoring/${sessionId}/snapshot/presign`);
        if (!presignRes.data.uploadUrl || !presignRes.data.objectKey) throw new Error('No presign data');
        console.log('   ✓ Presign URL received');

        // 8. Student: Commit Snapshot (mock - don't actually upload)
        console.log('\n8. Commit Snapshot Event...');
        const commitRes = await studentClient.post(`/proctoring/${sessionId}/snapshot/commit`, {
            objectKey: presignRes.data.objectKey,
            metadata: { mock: true }
        });
        if (!commitRes.data.ok) throw new Error('Commit failed');
        console.log('   ✓ Snapshot Committed');

        // 9. Instructor: List Sessions
        console.log('\n9. Instructor: List Sessions...');
        const sessionsRes = await instructorClient.get(`/proctoring/exams/${examId}/sessions`);
        if (sessionsRes.data.length === 0) throw new Error('No sessions found');
        console.log(`   ✓ Sessions Listed (${sessionsRes.data.length} found)`);

        // 10. Instructor: Get Session Events
        console.log('\n10. Get Session Events...');
        const eventsRes = await instructorClient.get(`/proctoring/sessions/${sessionId}/events`);
        if (!eventsRes.data.events || eventsRes.data.events.length === 0) throw new Error('No events');
        const eventTypes = eventsRes.data.events.map(e => e.type);
        if (!eventTypes.includes('heartbeat')) throw new Error('No heartbeat event');
        if (!eventTypes.includes('focus_change')) throw new Error('No focus_change event');
        if (!eventTypes.includes('snapshot')) throw new Error('No snapshot event');
        console.log(`   ✓ Events Retrieved (${eventsRes.data.events.length} events)`);

        // 11. Close Session
        console.log('\n11. Close Session...');
        const closeRes = await studentClient.post(`/proctoring/${sessionId}/close`);
        if (closeRes.data.status !== 'closed') throw new Error('Session not closed');
        console.log('   ✓ Session Closed');

        // 12. Cleanup
        if (!process.argv.includes('--no-cleanup')) {
            console.log('\n12. Cleanup...');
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
