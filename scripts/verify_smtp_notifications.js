const path = require('path');
const dotenv = require('dotenv');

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
    process.env.SMTP_ENABLED = 'false';
}

const baseUrlOverride = getArg('--base-url');
if (baseUrlOverride) {
    process.env.APP_BASE_URL = baseUrlOverride;
}

const sampleMode = hasFlag('--sample') || hasFlag('--no-db');
const sampleRecipient = getArg('--to') || 'test@example.com';

const notificationService = require('../backend/src/services/notificationService');
const emailService = require('../backend/src/services/emailService');
const db = require('../backend/src/db');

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

const run = async () => {
    console.log('=== SMTP Notification Verification ===');
    console.log(`Mode: ${process.env.EMAIL_ENABLED === 'true' ? 'send' : 'dry-run'}`);

    try {
        await db.query('SELECT 1');
    } catch (err) {
        if (!sampleMode) {
            console.error('Database check failed:', err.stack || err.message || err);
            throw err;
        }
        console.warn('Database not available, running sample mode.');
        const appBaseUrl = process.env.APP_BASE_URL || process.env.FRONTEND_BASE_URL || 'http://localhost:4000';
        const examPublishedTemplate = require('../backend/src/emails/templates/examPublished');
        const examGradedTemplate = require('../backend/src/emails/templates/examGraded');
        const assignmentPublishedTemplate = require('../backend/src/emails/templates/assignmentPublished');
        const assignmentGradedTemplate = require('../backend/src/emails/templates/assignmentGraded');

        const sampleExamLink = `${appBaseUrl.replace(/\/+$/, '')}/exams/sample-id/take`;
        const sampleAssignmentLink = `${appBaseUrl.replace(/\/+$/, '')}/`;

        console.log(`Sample recipient: ${sampleRecipient}`);

        const examPublished = examPublishedTemplate({
            examTitle: 'Sample Exam',
            courseTitle: 'Sample Course',
            link: sampleExamLink
        });
        await emailService.sendEmail(sampleRecipient, examPublished.subject, examPublished.html, examPublished.text);

        const examGraded = examGradedTemplate({
            examTitle: 'Sample Exam',
            courseTitle: 'Sample Course',
            link: sampleExamLink
        });
        await emailService.sendEmail(sampleRecipient, examGraded.subject, examGraded.html, examGraded.text);

        const assignmentPublished = assignmentPublishedTemplate({
            assignmentTitle: 'Sample Assignment',
            courseTitle: 'Sample Course',
            link: sampleAssignmentLink
        });
        await emailService.sendEmail(sampleRecipient, assignmentPublished.subject, assignmentPublished.html, assignmentPublished.text);

        const assignmentGraded = assignmentGradedTemplate({
            assignmentTitle: 'Sample Assignment',
            courseTitle: 'Sample Course',
            link: sampleAssignmentLink
        });
        await emailService.sendEmail(sampleRecipient, assignmentGraded.subject, assignmentGraded.html, assignmentGraded.text);

        await emailService.waitForIdle();
        console.log('Sample verification completed.');
        return;
    }

    const { examId, attemptId, assignmentId, submissionId } = await resolveIds();

    if (!examId && !attemptId && !assignmentId && !submissionId) {
        console.log('No records found. Provide IDs with --exam-id/--attempt-id/--assignment-id/--submission-id.');
        return;
    }

    if (examId) {
        console.log(`Trigger: Exam Published (${examId})`);
        await notificationService.notifyExamPublished(examId);
    }

    if (attemptId) {
        console.log(`Trigger: Exam Graded (${attemptId})`);
        await notificationService.notifyExamGraded(attemptId);
    }

    if (assignmentId) {
        console.log(`Trigger: Assignment Published (${assignmentId})`);
        await notificationService.notifyAssignmentPublished(assignmentId);
    }

    if (submissionId) {
        console.log(`Trigger: Assignment Graded (${submissionId})`);
        await notificationService.notifyAssignmentGraded(submissionId);
    }

    await emailService.waitForIdle();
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
