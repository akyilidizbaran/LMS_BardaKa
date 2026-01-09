const path = require('path');
const dotenv = require('dotenv');
const axios = require('axios');
const { CookieJar } = require('tough-cookie');
const { wrapper } = require('axios-cookiejar-support');

const args = process.argv.slice(2);
const hasFlag = (flag) => args.includes(flag);
const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : null;
};

const rootDir = path.join(__dirname, '..');
const API_BASE = getArg('--api-base') || process.env.API_BASE_URL || 'http://localhost/api';
const shouldAssert = !hasFlag('--no-assert');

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

if (!hasFlag('--send')) {
    process.env.EMAIL_ENABLED = 'false';
}

const baseUrlOverride = getArg('--base-url');
if (baseUrlOverride) {
    process.env.APP_BASE_URL = baseUrlOverride;
}

const notificationService = require('../backend/src/services/notificationService');
const emailService = require('../backend/src/services/emailService');
const db = require('../backend/src/db');

const createClient = () => wrapper(axios.create({
    jar: new CookieJar(),
    withCredentials: true,
    baseURL: API_BASE
}));

const adminClient = createClient();
const instructorClient = createClient();
const studentClient = createClient();

const isApiAvailable = async () => {
    try {
        await axios.get(`${API_BASE}/health`);
        return true;
    } catch (err) {
        return false;
    }
};

const pickLatestId = async (query, params = []) => {
    const res = await db.query(query, params);
    return res.rows[0]?.id || null;
};

const resolveIds = async () => {
    const examId = getArg('--exam-id') || await pickLatestId(
        'SELECT id FROM exams ORDER BY created_at DESC NULLS LAST LIMIT 1'
    );
    const attemptId = getArg('--attempt-id') || await pickLatestId(
        'SELECT id FROM exam_attempts ORDER BY submitted_at DESC NULLS LAST, started_at DESC NULLS LAST LIMIT 1'
    );
    const assignmentId = getArg('--assignment-id') || await pickLatestId(
        'SELECT id FROM assignments ORDER BY created_at DESC NULLS LAST LIMIT 1'
    );
    const submissionId = getArg('--submission-id') || await pickLatestId(
        'SELECT id FROM submissions ORDER BY graded_at DESC NULLS LAST, submitted_at DESC NULLS LAST LIMIT 1'
    );

    return { examId, attemptId, assignmentId, submissionId };
};

const runApiFlow = async () => {
    const uniqueCode = `RESEND-${Date.now()}`;
    const instructorEmail = 'resend_inst@test.com';
    const studentEmail = 'resend_stu@test.com';

    console.log('API flow: creating course/users/exam/assignment...');

    await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });
    const courseRes = await adminClient.post('/courses', {
        code: uniqueCode,
        title: 'Resend Verification Course'
    });
    const courseId = courseRes.data.id;

    await adminClient.post('/auth/dev-login', { email: instructorEmail, role: 'instructor' });
    await adminClient.post('/auth/dev-login', { email: studentEmail, role: 'student' });
    await adminClient.post('/auth/dev-login', { email: 'admin@example.com', role: 'admin' });

    await adminClient.post(`/courses/${courseId}/enroll`, { email: instructorEmail, roleInCourse: 'instructor' });
    await adminClient.post(`/courses/${courseId}/enroll`, { email: studentEmail, roleInCourse: 'student' });

    await instructorClient.post('/auth/dev-login', { email: instructorEmail });

    const categoryRes = await instructorClient.post('/qbank/categories', {
        name: `Resend Category ${Date.now()}`
    });
    const categoryId = categoryRes.data.id;

    const questionRes = await instructorClient.post('/qbank/questions', {
        prompt: 'Explain the concept in one sentence.',
        type: 'long_answer',
        categoryId
    });
    const questionId = questionRes.data.id;

    const examRes = await instructorClient.post('/exams', {
        courseId,
        title: 'Resend Exam',
        description: 'Notification verification exam'
    });
    const examId = examRes.data.id;

    await instructorClient.post(`/exams/${examId}/questions`, {
        qbankQuestionId: questionId,
        points: 1,
        position: 1
    });

    await instructorClient.patch(`/exams/${examId}`, { status: 'published' });

    const assignmentRes = await instructorClient.post(`/assignments/course/${uniqueCode}`, {
        title: 'Resend Assignment',
        description: 'Notification verification assignment'
    });
    const assignmentId = assignmentRes.data.id;

    await studentClient.post('/auth/dev-login', { email: studentEmail });

    const submitRes = await studentClient.post(`/assignments/${assignmentId}/submit/finish`, {
        key: `dry-run-${Date.now()}`
    });
    const submissionId = submitRes.data.id;

    const startRes = await studentClient.post(`/exams/${examId}/start`);
    const attemptId = startRes.data.id;

    await studentClient.post(`/exams/${examId}/submit`, {
        answers: {
            [questionId]: 'Test answer for verification'
        }
    });

    await instructorClient.post('/auth/dev-login', { email: instructorEmail });
    await instructorClient.post(`/assignments/submissions/${submissionId}/grade`, {
        grade: 1,
        maxScore: 1,
        feedback: 'Looks good'
    });
    await instructorClient.post(`/exams/attempts/${attemptId}/grade`, {
        grades: [{ questionId, score: 1, feedback: 'Reviewed' }]
    });

    console.log('API flow completed.');

    return { examId, attemptId, assignmentId, submissionId };
};

const runDirectAssertions = async (ids) => {
    const statsBefore = emailService.getStats().dryRunCount;

    if (ids.examId) {
        console.log(`Direct trigger: Exam Published (${ids.examId})`);
        await notificationService.notifyExamPublished(ids.examId);
    }

    if (ids.attemptId) {
        console.log(`Direct trigger: Exam Graded (${ids.attemptId})`);
        await notificationService.notifyExamGraded(ids.attemptId);
    }

    if (ids.assignmentId) {
        console.log(`Direct trigger: Assignment Published (${ids.assignmentId})`);
        await notificationService.notifyAssignmentPublished(ids.assignmentId);
    }

    if (ids.submissionId) {
        console.log(`Direct trigger: Assignment Graded (${ids.submissionId})`);
        await notificationService.notifyAssignmentGraded(ids.submissionId);
    }

    await emailService.waitForIdle();
    const statsAfter = emailService.getStats().dryRunCount;

    if (process.env.EMAIL_ENABLED !== 'true' && statsAfter === statsBefore) {
        throw new Error('No dry-run emails logged. Ensure there are enrolled students for the selected records.');
    }
};

const run = async () => {
    console.log('=== Resend Notification Verification ===');
    console.log(`Mode: ${process.env.EMAIL_ENABLED === 'true' ? 'send' : 'dry-run'}`);
    console.log(`API base: ${API_BASE}`);

    await db.query('SELECT 1');

    let ids = null;
    if (!hasFlag('--direct')) {
        const apiReady = await isApiAvailable();
        if (!apiReady) {
            console.warn('API is not reachable. Falling back to direct notification triggers.');
        } else {
            ids = await runApiFlow();
        }
    }

    if (!ids) {
        ids = await resolveIds();
        if (!ids.examId && !ids.attemptId && !ids.assignmentId && !ids.submissionId) {
            throw new Error('No records found. Provide IDs with --exam-id/--attempt-id/--assignment-id/--submission-id.');
        }
    }

    if (shouldAssert) {
        await runDirectAssertions(ids);
    } else {
        console.log('Skipping direct dry-run assertions (--no-assert).');
    }

    console.log('Verification completed.');
};

run()
    .catch((err) => {
        console.error('Verification failed:', err.stack || err.message || err);
        process.exitCode = 1;
    })
    .finally(async () => {
        try {
            await db.pool.end();
        } catch (err) {
            // Ignore pool shutdown errors.
        }
    });
