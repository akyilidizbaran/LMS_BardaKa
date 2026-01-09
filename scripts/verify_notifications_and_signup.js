const path = require('path');
const crypto = require('crypto');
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

const API_BASE = getArg('--api-base') || process.env.API_BASE_URL || 'http://localhost:3000/api';

const db = require('../backend/src/db');
const notificationService = require('../backend/src/services/notificationService');

const createClient = () => wrapper(axios.create({
    jar: new CookieJar(),
    withCredentials: true,
    baseURL: API_BASE
}));

const adminClient = createClient();
const instructorClient = createClient();
const studentClient = createClient();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isApiAvailable = async () => {
    try {
        await axios.get(`${API_BASE}/health`);
        return true;
    } catch (err) {
        return false;
    }
};

const getLogCount = async ({ eventType, relatedEntityId = null, userId = null, toEmail = null }) => {
    const res = await db.query(
        `SELECT COUNT(*)::int as count
         FROM email_logs
         WHERE event_type = $1
           AND ($2::text IS NULL OR related_entity_id = $2)
           AND ($3::text IS NULL OR user_id = $3)
           AND ($4::text IS NULL OR to_email = $4)`,
        [eventType, relatedEntityId, userId, toEmail]
    );
    return res.rows[0]?.count || 0;
};

const waitForLog = async (opts, timeoutMs = 8000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const count = await getLogCount(opts);
        if (count > 0) return count;
        await sleep(300);
    }
    throw new Error(`Timed out waiting for log ${opts.eventType}`);
};

const insertSignupToken = async (email) => {
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const tokenId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
    await db.query(
        `INSERT INTO signup_tokens (id, email, token_hash, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [tokenId, email, tokenHash, expiresAt]
    );
    return { token, tokenId };
};

const run = async () => {
    console.log('=== Notifications + Signup Verification ===');
    console.log(`API base: ${API_BASE}`);
    console.log(`Mode: ${process.env.EMAIL_ENABLED === 'true' ? 'send' : 'dry-run'}`);

    const apiReady = await isApiAvailable();
    if (!apiReady) {
        throw new Error('API is not reachable. Start the backend and retry.');
    }

    const signupEmail = `signup_${Date.now()}@example.com`;
    await axios.post(`${API_BASE}/auth/request-signup-link`, { email: signupEmail });
    await waitForLog({ eventType: 'SIGNUP_LINK', toEmail: signupEmail });
    console.log('Signup link request logged.');

    const tokenEmail = `token_${Date.now()}@example.com`;
    const { token } = await insertSignupToken(tokenEmail);

    const validateRes = await axios.get(`${API_BASE}/auth/signup-token/validate`, {
        params: { token }
    });
    if (!validateRes.data?.valid) {
        throw new Error('Signup token validation failed.');
    }
    console.log('Signup token validation passed.');

    const registerRes = await axios.post(`${API_BASE}/auth/register-with-token`, {
        token,
        name: 'Verify User'
    });
    if (!registerRes.data?.ok) {
        throw new Error('Register-with-token failed.');
    }
    console.log('Register-with-token passed.');

    const adminEmail = `admin_${Date.now()}@example.com`;
    const instructorEmail = `instructor_${Date.now()}@example.com`;
    const studentEmail = `student_${Date.now()}@example.com`;
    const courseCode = `NTF-${Date.now()}`;

    await adminClient.post('/auth/dev-login', { email: adminEmail, role: 'admin' });
    const courseRes = await adminClient.post('/courses', { code: courseCode, title: 'Notify Verify Course' });
    const courseId = courseRes.data.id;

    await adminClient.post(`/courses/${courseId}/enroll`, { email: instructorEmail, roleInCourse: 'instructor' });
    await adminClient.post(`/courses/${courseId}/enroll`, { email: studentEmail, roleInCourse: 'student' });

    await instructorClient.post('/auth/dev-login', { email: instructorEmail, role: 'instructor' });
    const studentLogin = await studentClient.post('/auth/dev-login', { email: studentEmail, role: 'student' });
    const studentUserId = studentLogin.data?.user?.id;

    const examRes = await instructorClient.post('/exams', {
        courseId,
        title: 'Notify Verify Exam',
        description: 'Exam for notification verification'
    });
    const examId = examRes.data.id;
    await instructorClient.patch(`/exams/${examId}`, { status: 'published' });

    const assignmentRes = await instructorClient.post('/assignments', {
        courseId,
        title: 'Notify Verify Assignment',
        description: 'Assignment for notification verification'
    });
    const assignmentId = assignmentRes.data.id;

    const attemptRes = await studentClient.post(`/exams/${examId}/start`);
    const attemptId = attemptRes.data.id;

    await waitForLog({ eventType: 'EXAM_STARTED', relatedEntityId: attemptId });
    console.log('Exam started notification logged.');

    await waitForLog({
        eventType: 'ASSIGNMENT_ASSIGNED',
        relatedEntityId: assignmentId,
        userId: studentUserId
    });
    console.log('Assignment assigned notification logged.');

    const examLogCountBefore = await getLogCount({ eventType: 'EXAM_STARTED', relatedEntityId: attemptId });
    await studentClient.post(`/exams/${examId}/start`);
    await sleep(500);
    const examLogCountAfter = await getLogCount({ eventType: 'EXAM_STARTED', relatedEntityId: attemptId });
    if (examLogCountAfter !== examLogCountBefore) {
        throw new Error('Exam started dedup failed (log count changed).');
    }

    const assignmentLogCountBefore = await getLogCount({
        eventType: 'ASSIGNMENT_ASSIGNED',
        relatedEntityId: assignmentId
    });
    await notificationService.notifyAssignmentAssigned(assignmentId);
    await sleep(500);
    const assignmentLogCountAfter = await getLogCount({
        eventType: 'ASSIGNMENT_ASSIGNED',
        relatedEntityId: assignmentId
    });
    if (assignmentLogCountAfter !== assignmentLogCountBefore) {
        throw new Error('Assignment assigned dedup failed (log count changed).');
    }

    console.log('Dedup checks passed.');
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
