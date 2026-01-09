const path = require('path');
const dotenv = require('dotenv');
const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const args = process.argv.slice(2);
const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : null;
};

const rootDir = path.join(__dirname, '..');

const loadEnv = () => {
    dotenv.config({ path: path.join(rootDir, 'secrets', 'oauth.env') });
    dotenv.config({ path: path.join(rootDir, 'secrets', 'app.env') });
    dotenv.config({ path: path.join(rootDir, 'secrets', 'integrations.env') });
    dotenv.config({ path: path.join(rootDir, 'secrets', 'minio.env') });
    if (process.env.NODE_ENV !== 'production') {
        dotenv.config({ path: path.join(rootDir, 'backend', '.env'), override: true });
    }
};

loadEnv();

const API_BASE = getArg('--api-base') || process.env.API_BASE_URL || 'http://localhost:3000/api';

const createClient = () => wrapper(axios.create({
    jar: new CookieJar(),
    withCredentials: true,
    baseURL: API_BASE
}));

const adminClient = createClient();
const instructorClient = createClient();
const studentClient = createClient();

const run = async () => {
    console.log('=== Proctoring v2 Verification ===');
    console.log(`API base: ${API_BASE}`);

    await axios.get(`${API_BASE}/health`);

    const adminEmail = `proctor_admin_${Date.now()}@example.com`;
    const instructorEmail = `proctor_instructor_${Date.now()}@example.com`;
    const studentEmail = `proctor_student_${Date.now()}@example.com`;
    const courseCode = `PRO-${Date.now()}`;

    await adminClient.post('/auth/dev-login', { email: adminEmail, role: 'admin' });
    const courseRes = await adminClient.post('/courses', { code: courseCode, title: 'Proctoring v2 Course' });
    const courseId = courseRes.data.id;

    await adminClient.post(`/courses/${courseId}/enroll`, { email: instructorEmail, roleInCourse: 'instructor' });
    await adminClient.post(`/courses/${courseId}/enroll`, { email: studentEmail, roleInCourse: 'student' });

    await instructorClient.post('/auth/dev-login', { email: instructorEmail, role: 'instructor' });
    await studentClient.post('/auth/dev-login', { email: studentEmail, role: 'student' });

    const examRes = await instructorClient.post('/exams', {
        courseId,
        title: 'Proctoring v2 Exam',
        description: 'Exam for proctoring v2 verification',
        proctoringRequired: true
    });
    const examId = examRes.data.id;
    await instructorClient.patch(`/exams/${examId}`, { status: 'published' });

    const attemptRes = await studentClient.post(`/exams/${examId}/start`);
    const attemptId = attemptRes.data.id;

    const idPresign = await studentClient.post(`/exams/attempts/${attemptId}/proctoring/id-photo/presign`, {
        fileName: 'id.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 12345
    });

    if (!idPresign.data.key || !idPresign.data.uploadUrl) {
        throw new Error('ID presign failed.');
    }

    const videoPresign = await studentClient.post(`/exams/attempts/${attemptId}/proctoring/video/presign`, {
        mimeType: 'video/webm',
        sizeBytes: 2048,
        partIndex: 0,
        startedAt: new Date().toISOString(),
        endedAt: new Date().toISOString()
    });

    if (!videoPresign.data.key || !videoPresign.data.uploadUrl) {
        throw new Error('Video presign failed.');
    }

    await studentClient.post(`/exams/attempts/${attemptId}/proctoring/event`, {
        type: 'FOCUS_LOST',
        at: new Date().toISOString(),
        meta: { reason: 'verify' }
    });
    await studentClient.post(`/exams/attempts/${attemptId}/proctoring/event`, {
        type: 'VISIBILITY_HIDDEN',
        at: new Date().toISOString(),
        meta: { hidden: true }
    });

    let studentDenied = false;
    try {
        await studentClient.get(`/exams/attempts/${attemptId}/proctoring/report`);
    } catch (err) {
        studentDenied = err.response?.status === 403;
    }
    if (!studentDenied) {
        throw new Error('Expected report to be forbidden for students.');
    }

    const reportRes = await instructorClient.get(`/exams/attempts/${attemptId}/proctoring/report`);
    const report = reportRes.data;

    if (!report.proctoring?.idPhotoKey || !report.proctoring?.idPhotoUrl) {
        throw new Error('Missing ID photo data in report.');
    }
    if (!Array.isArray(report.proctoring.videoParts) || report.proctoring.videoParts.length === 0) {
        throw new Error('Missing video parts in report.');
    }
    if (!Array.isArray(report.proctoring.events) || report.proctoring.events.length < 2) {
        throw new Error('Missing events in report.');
    }

    console.log('Proctoring v2 verification passed.');
};

run().catch((err) => {
    console.error('Verification failed:', err.response?.data || err.message || err);
    process.exitCode = 1;
});
