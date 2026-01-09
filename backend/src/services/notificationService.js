const db = require('../db');
const emailService = require('./emailService');

const examPublishedTemplate = require('../emails/templates/examPublished');
const examGradedTemplate = require('../emails/templates/examGraded');
const examStartedTemplate = require('../emails/templates/examStarted');
const assignmentAssignedTemplate = require('../emails/templates/assignmentAssigned');
const assignmentGradedTemplate = require('../emails/templates/assignmentGraded');

const normalizeBaseUrl = (url) => String(url || '').replace(/\/+$/, '');

const getAppBaseUrl = () => {
    const base = process.env.APP_BASE_URL || process.env.FRONTEND_BASE_URL || 'http://localhost:4000';
    return normalizeBaseUrl(base);
};

const getCourseStudentRecipients = async (courseId) => {
    const res = await db.query(
        `SELECT DISTINCT u.id as user_id, u.email
         FROM enrollments e
         JOIN users u ON e.user_id = u.id
         WHERE e.course_id = $1 AND e.role_in_course = 'student' AND u.email IS NOT NULL AND u.email <> ''`,
        [courseId]
    );
    return res.rows.filter((row) => row.email);
};

const getExistingLogUserIds = async (eventType, relatedEntityId, userIds) => {
    if (!userIds || userIds.length === 0) return new Set();
    try {
        const res = await db.query(
            `SELECT user_id FROM email_logs
             WHERE event_type = $1 AND related_entity_id = $2 AND user_id = ANY($3::text[])`,
            [eventType, relatedEntityId, userIds]
        );
        return new Set(res.rows.map((row) => row.user_id));
    } catch (err) {
        console.warn('[EmailLog] lookup failed:', err.message);
        return new Set();
    }
};

const hasEmailLog = async (eventType, relatedEntityId) => {
    try {
        const res = await db.query(
            `SELECT 1 FROM email_logs WHERE event_type = $1 AND related_entity_id = $2 LIMIT 1`,
            [eventType, relatedEntityId]
        );
        return res.rows.length > 0;
    } catch (err) {
        console.warn('[EmailLog] lookup failed:', err.message);
        return false;
    }
};

const notifyExamPublished = async (examId) => {
    try {
        const examRes = await db.query(
            `SELECT e.id, e.title, e.course_id, c.title as course_title
             FROM exams e
             JOIN courses c ON e.course_id = c.id
             WHERE e.id = $1`,
            [examId]
        );

        if (examRes.rows.length === 0) {
            console.warn('[NotifyExamPublished] Exam not found:', examId);
            return;
        }

        const exam = examRes.rows[0];
        const recipients = await getCourseStudentRecipients(exam.course_id);
        if (recipients.length === 0) {
            console.warn('[NotifyExamPublished] No student emails for course:', exam.course_id);
            return;
        }

        const link = `${getAppBaseUrl()}/exams/${exam.id}/take`;
        const { subject, text, html } = examPublishedTemplate({
            examTitle: exam.title,
            courseTitle: exam.course_title,
            link
        });

        const messages = recipients.map((rec) => ({
            to: rec.email,
            subject,
            html,
            text,
            meta: {
                eventType: 'EXAM_PUBLISHED',
                userId: rec.user_id,
                relatedEntityType: 'EXAM',
                relatedEntityId: exam.id
            }
        }));
        return await emailService.sendBatch(messages);
    } catch (err) {
        console.error('[NotifyExamPublished] Error:', err.message);
    }
};

const notifyExamStarted = async (attemptId) => {
    try {
        if (await hasEmailLog('EXAM_STARTED', attemptId)) {
            return;
        }

        const attemptRes = await db.query(
            `SELECT ea.id as attempt_id, ea.student_id, e.id as exam_id, e.title as exam_title,
                    c.title as course_title, u.email as student_email
             FROM exam_attempts ea
             JOIN exams e ON ea.exam_id = e.id
             JOIN courses c ON e.course_id = c.id
             JOIN users u ON ea.student_id = u.id
             WHERE ea.id = $1`,
            [attemptId]
        );

        if (attemptRes.rows.length === 0) {
            console.warn('[NotifyExamStarted] Attempt not found:', attemptId);
            return;
        }

        const data = attemptRes.rows[0];
        if (!data.student_email) {
            console.warn('[NotifyExamStarted] Student email missing for attempt:', attemptId);
            return;
        }

        const link = `${getAppBaseUrl()}/exams/${data.exam_id}/take`;
        const { subject, text, html } = examStartedTemplate({
            examTitle: data.exam_title,
            courseTitle: data.course_title,
            link
        });

        return await emailService.sendEmail({
            to: data.student_email,
            subject,
            html,
            text,
            meta: {
                eventType: 'EXAM_STARTED',
                userId: data.student_id,
                relatedEntityType: 'EXAM_ATTEMPT',
                relatedEntityId: attemptId
            }
        });
    } catch (err) {
        console.error('[NotifyExamStarted] Error:', err.message);
    }
};

const notifyExamGraded = async (attemptId) => {
    try {
        const attemptRes = await db.query(
            `SELECT ea.id as attempt_id, ea.student_id, e.id as exam_id, e.title as exam_title,
                    c.title as course_title, u.email as student_email
             FROM exam_attempts ea
             JOIN exams e ON ea.exam_id = e.id
             JOIN courses c ON e.course_id = c.id
             JOIN users u ON ea.student_id = u.id
             WHERE ea.id = $1`,
            [attemptId]
        );

        if (attemptRes.rows.length === 0) {
            console.warn('[NotifyExamGraded] Attempt not found:', attemptId);
            return;
        }

        const data = attemptRes.rows[0];
        if (!data.student_email) {
            console.warn('[NotifyExamGraded] Student email missing for attempt:', attemptId);
            return;
        }

        const link = `${getAppBaseUrl()}/exams/${data.exam_id}/take`;
        const { subject, text, html } = examGradedTemplate({
            examTitle: data.exam_title,
            courseTitle: data.course_title,
            link
        });

        return await emailService.sendEmail({
            to: data.student_email,
            subject,
            html,
            text,
            meta: {
                eventType: 'EXAM_GRADED',
                userId: data.student_id,
                relatedEntityType: 'EXAM_ATTEMPT',
                relatedEntityId: attemptId
            }
        });
    } catch (err) {
        console.error('[NotifyExamGraded] Error:', err.message);
    }
};

const notifyAssignmentAssigned = async (assignmentId) => {
    try {
        const assignmentRes = await db.query(
            `SELECT a.id, a.title, a.course_id, c.title as course_title
             FROM assignments a
             JOIN courses c ON a.course_id = c.id
             WHERE a.id = $1`,
            [assignmentId]
        );

        if (assignmentRes.rows.length === 0) {
            console.warn('[NotifyAssignmentAssigned] Assignment not found:', assignmentId);
            return;
        }

        const assignment = assignmentRes.rows[0];
        const recipients = await getCourseStudentRecipients(assignment.course_id);
        if (recipients.length === 0) {
            console.warn('[NotifyAssignmentAssigned] No student emails for course:', assignment.course_id);
            return;
        }

        const userIds = recipients.map((rec) => rec.user_id);
        const alreadySent = await getExistingLogUserIds('ASSIGNMENT_ASSIGNED', assignmentId, userIds);

        const link = `${getAppBaseUrl()}/`;
        const { subject, text, html } = assignmentAssignedTemplate({
            assignmentTitle: assignment.title,
            courseTitle: assignment.course_title,
            link
        });

        const messages = recipients
            .filter((rec) => !alreadySent.has(rec.user_id))
            .map((rec) => ({
                to: rec.email,
                subject,
                html,
                text,
                meta: {
                    eventType: 'ASSIGNMENT_ASSIGNED',
                    userId: rec.user_id,
                    relatedEntityType: 'ASSIGNMENT',
                    relatedEntityId: assignmentId
                }
            }));

        if (messages.length === 0) {
            return;
        }

        return await emailService.sendBatch(messages);
    } catch (err) {
        console.error('[NotifyAssignmentAssigned] Error:', err.message);
    }
};

const notifyAssignmentGraded = async (submissionId) => {
    try {
        const submissionRes = await db.query(
            `SELECT s.id as submission_id, s.student_user_id as student_id, a.id as assignment_id, a.title as assignment_title,
                    c.title as course_title, u.email as student_email
             FROM submissions s
             JOIN assignments a ON s.assignment_id = a.id
             JOIN courses c ON a.course_id = c.id
             JOIN users u ON s.student_user_id = u.id
             WHERE s.id = $1`,
            [submissionId]
        );

        if (submissionRes.rows.length === 0) {
            console.warn('[NotifyAssignmentGraded] Submission not found:', submissionId);
            return;
        }

        const data = submissionRes.rows[0];
        if (!data.student_email) {
            console.warn('[NotifyAssignmentGraded] Student email missing for submission:', submissionId);
            return;
        }

        const link = `${getAppBaseUrl()}/`;
        const { subject, text, html } = assignmentGradedTemplate({
            assignmentTitle: data.assignment_title,
            courseTitle: data.course_title,
            link
        });

        return await emailService.sendEmail({
            to: data.student_email,
            subject,
            html,
            text,
            meta: {
                eventType: 'ASSIGNMENT_GRADED',
                userId: data.student_id,
                relatedEntityType: 'SUBMISSION',
                relatedEntityId: submissionId
            }
        });
    } catch (err) {
        console.error('[NotifyAssignmentGraded] Error:', err.message);
    }
};

module.exports = {
    notifyExamPublished,
    notifyExamStarted,
    notifyExamGraded,
    notifyAssignmentAssigned,
    notifyAssignmentGraded,
    notifyAssignmentPublished: notifyAssignmentAssigned
};
