
import fetch from 'node-fetch';
import { strict as assert } from 'assert';

const API_BASE = 'http://127.0.0.1:3000/api';
let ADMIN_TOKEN, INSTRUCTOR_TOKEN, STUDENT_TOKEN;
let COURSE_ID, EXAM_ID, QUESTION_ID, ATTEMPT_ID;

async function request(method, endpoint, token, body = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Cookie'] = `access_token=${token}`;
    const opts = { method, headers };
    if (body) opts.body = JSON.stringify(body);

    const res = await fetch(`${API_BASE}${endpoint}`, opts);
    const text = await res.text();
    try {
        if (!res.ok) throw new Error(`${method} ${endpoint} Failed: ${res.status} ${text}`);
        return text ? JSON.parse(text) : {};
    } catch (e) {
        throw new Error(e.message);
    }
}

async function login(email, role) {
    const res = await fetch(`${API_BASE}/auth/dev-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, role })
    });
    const data = await res.json();
    if (!res.ok) throw new Error('Login failed: ' + JSON.stringify(data));
    return data; // { user, token }
}

async function run() {
    console.log('--- Verify File Upload Question ---');
    try {
        // 1. Setup Environment
        console.log('1. Setup...');
        const admin = await login('admin_filetest@example.com', 'admin');
        ADMIN_TOKEN = admin.token;
        const instructor = await login('inst_filetest@example.com', 'instructor');
        INSTRUCTOR_TOKEN = instructor.token;
        const student = await login('stud_filetest@example.com', 'student');
        STUDENT_TOKEN = student.token;

        // Create Course (as Admin)
        const courses = await request('GET', '/courses', ADMIN_TOKEN);
        let course = courses.find(c => c.code === 'FILE101');
        if (!course) {
            course = await request('POST', '/courses', ADMIN_TOKEN, {
                code: 'FILE101', title: 'File Upload Test Course'
            });
        }
        COURSE_ID = course.id;

        // Enroll Users
        await request('POST', `/courses/${COURSE_ID}/enroll`, ADMIN_TOKEN, { email: instructor.user.email, role: 'instructor' });
        await request('POST', `/courses/${COURSE_ID}/enroll`, ADMIN_TOKEN, { email: student.user.email, role: 'student' });
        console.log('Users enrolled & Admin setup complete.');

        // 2. Instructor: Create Exam & Question
        console.log('2. Creating Exam & File Question...');

        // Create Question
        const qPayload = {
            prompt: 'Upload your thesis.',
            type: 'file_upload',
            difficulty: 'medium',
            config: { allowedExtensions: '.pdf,.txt', maxSizeMB: 5 }
        };
        // Need to use Instructor token but endpoint is /api/qbank/questions
        // QBank routes require admin/instructor.
        const qRes = await request('POST', '/qbank/questions', INSTRUCTOR_TOKEN, qPayload);
        QUESTION_ID = qRes.questions ? qRes.questions[0].id : qRes.id; // API varies? check create response.
        // wait, qbank POST returns the created question usually? 
        // Need to check route: "res.json({ message: 'Created', questions: [newQ] })" or similar.
        // Let's assume it lists them or returns one. Reference code: return `res.status(201).json(result.rows[0])`.
        // So `qRes` IS the question.
        if (!QUESTION_ID) QUESTION_ID = qRes.id;

        // Create Exam
        const exam = await request('POST', '/exams', INSTRUCTOR_TOKEN, {
            title: 'File Upload Exam',
            courseId: COURSE_ID,
            timeLimit: 60,
            startTime: new Date().toISOString(),
            endTime: new Date(Date.now() + 86400000).toISOString()
        });
        EXAM_ID = exam.id;

        // Add Question to Exam
        await request('POST', `/exams/${EXAM_ID}/questions`, INSTRUCTOR_TOKEN, {
            questionIds: [QUESTION_ID],
            points: 10
        });

        // Publish
        await request('PATCH', `/exams/${EXAM_ID}/publish`, INSTRUCTOR_TOKEN, { published: true });
        console.log('Exam published.');

        // 3. Student: Start Exam & Upload
        console.log('3. Student taking exam...');
        const attempt = await request('POST', `/exams/${EXAM_ID}/start`, STUDENT_TOKEN);
        ATTEMPT_ID = attempt.id;

        // Verify we see config in take
        const takeData = await request('GET', `/exams/${EXAM_ID}/take`, STUDENT_TOKEN);
        const qData = takeData.questions.find(q => q.qbank_question_id === QUESTION_ID);
        assert.ok(qData.config, 'Config should be present in take response');
        assert.equal(qData.config.maxSizeMB, 5);

        // Upload File
        console.log('   Getting presign URL...');
        const fileName = 'test_upload.txt';
        const fileContent = 'Hello World File Content';
        const presign = await request('POST', `/exams/${EXAM_ID}/upload-url`, STUDENT_TOKEN, {
            fileName, mimeType: 'text/plain'
        });

        console.log('   Uploading to MinIO...');
        const uploadRes = await fetch(presign.uploadUrl, {
            method: 'PUT',
            body: fileContent,
            headers: { 'Content-Type': 'text/plain' }
        });
        if (!uploadRes.ok) throw new Error('MinIO direct upload failed');

        // Submit Exam
        console.log('   Submitting exam...');
        const answerData = {
            fileKey: presign.key,
            fileName,
            mimeType: 'text/plain',
            sizeBytes: Buffer.byteLength(fileContent)
        };

        const submitRes = await request('POST', `/exams/${EXAM_ID}/submit`, STUDENT_TOKEN, {
            answers: { [QUESTION_ID]: answerData }
        });
        assert.equal(submitRes.status, 'pending', 'Status should be pending for manual grade');

        // 4. Instructor: Verify & Grade
        console.log('4. Instructor Grading...');

        // Check Pending List
        const pendingList = await request('GET', '/exams/attempts/pending-grading', INSTRUCTOR_TOKEN);
        const pendingItem = pendingList.find(p => p.attempt_id === ATTEMPT_ID);
        assert.ok(pendingItem, 'Attempt should be in pending list');

        // Get Detail & Download Link
        const detail = await request('GET', `/exams/${EXAM_ID}/attempts/${ATTEMPT_ID}`, INSTRUCTOR_TOKEN);
        const ans = detail.answers.find(a => a.questionId === QUESTION_ID);

        // Parse answerData
        const storedData = typeof ans.answerData === 'string' ? JSON.parse(ans.answerData) : ans.answerData;
        assert.equal(storedData.fileName, fileName);
        assert.ok(storedData.fileKey);

        // Get Download URL
        console.log('   Verifying download link generation...');
        // Note: Route is /api/exams/attempts/:id/download-url
        const dlRes = await request('GET', `/exams/attempts/${ATTEMPT_ID}/download-url?key=${encodeURIComponent(storedData.fileKey)}`, INSTRUCTOR_TOKEN);
        assert.ok(dlRes.downloadUrl, 'Download URL should be returned');

        // Grade it
        await request('POST', `/exams/attempts/${ATTEMPT_ID}/grade`, INSTRUCTOR_TOKEN, {
            grades: [{ questionId: QUESTION_ID, score: 1, feedback: 'Great file.' }]
        });

        // Verify status
        const finalDetail = await request('GET', `/exams/${EXAM_ID}/attempts/${ATTEMPT_ID}`, INSTRUCTOR_TOKEN);
        assert.equal(finalDetail.attempt.grading_status, 'graded');
        assert.equal(finalDetail.attempt.score, 10); // 100% of 10 points

        console.log('SUCCESS: End-to-End File Upload Verification Passed.');

    } catch (e) {
        console.error('FAILED:', e.message);
        process.exit(1);
    }
}

run();
