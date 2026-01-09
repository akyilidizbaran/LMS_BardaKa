/**
 * verify_question_types.js
 * Verifies the 12 question types flow.
 */

const fs = require('fs');
const axios = require('axios');
const path = require('path');

const BASE_URL = 'http://127.0.0.1:3000';
const LOG_FILE = path.join(__dirname, '../verify_qtypes_log.txt');

function fileLog(msg) {
    const time = new Date().toISOString();
    const line = `[${time}] ${msg}\n`;
    fs.appendFileSync(LOG_FILE, line);
    console.log(msg);
}

// Global Auth Tokens
let ADMIN_TOKEN = null;
let STUDENT_TOKEN = null;
let STUDENT_ID = null;
let COURSE_ID = null;
let EXAM_ID = null;

// Question IDs
let Q_MCQ_ID = null;
let Q_TF_ID = null;
let Q_CALC_ID = null;
let Q_TEXT_ID = null;

async function request(method, url, data, token) {
    try {
        const headers = { 'Content-Type': 'application/json' };
        if (token) {
            headers['Cookie'] = `access_token=${token}`;
        }
        const config = {
            method,
            url: `${BASE_URL}${url}`,
            data,
            headers,
            withCredentials: true
        };
        const res = await axios(config);

        // Capture Set-Cookie if login
        if (url.includes('/login') && res.headers['set-cookie']) {
            const cookies = res.headers['set-cookie'];
            const tokenCookie = cookies.find(c => c.startsWith('access_token='));
            if (tokenCookie) {
                return { data: res.data, token: tokenCookie.split(';')[0].split('=')[1] };
            }
        }
        return { data: res.data };
    } catch (err) {
        fileLog(`Error ${method} ${url}: ${err.response?.status} - ${JSON.stringify(err.response?.data)}`);
        throw err;
    }
}

async function run() {
    fileLog('--- Verify Question Types Start ---');

    try {
        // 1. Admin Login
        fileLog('1. Logging in Admin...');
        const adminRes = await request('POST', '/api/auth/dev-login', { email: 'admin@example.com', role: 'admin' });
        ADMIN_TOKEN = adminRes.token || adminRes.data.token;

        // 2. Create Course
        fileLog('2. Creating Course...');
        const courseRes = await request('POST', '/api/courses', {
            code: `QT-${Date.now()}`,
            title: 'QTypes Verification Course'
        }, ADMIN_TOKEN);
        COURSE_ID = courseRes.data.id;

        // 3. Create Questions (MCQ, TF, Calc, Text)
        fileLog('3. Creating Questions...');

        // MCQ Single
        const q1 = await request('POST', '/api/qbank/questions', {
            prompt: 'Verify MCQ?',
            type: 'mcq',
            choices: [{ key: 'a', text: 'Yes' }, { key: 'b', text: 'No' }],
            correctKey: 'a',
            difficulty: 'medium'
        }, ADMIN_TOKEN);
        Q_MCQ_ID = q1.data.id;

        // True False
        const q2 = await request('POST', '/api/qbank/questions', {
            prompt: 'Verify TF?',
            type: 'true_false',
            correctKey: 'true'
        }, ADMIN_TOKEN);
        Q_TF_ID = q2.data.id;

        // Calculation
        const q3 = await request('POST', '/api/qbank/questions', {
            prompt: 'Calc 10 + 10?',
            type: 'calculation',
            correctKey: { value: 20 },
            config: { tolerance: 0.1 }
        }, ADMIN_TOKEN);
        Q_CALC_ID = q3.data.id;

        // Text (Manual)
        const q4 = await request('POST', '/api/qbank/questions', {
            prompt: 'Write Essay',
            type: 'long_answer',
            rubric: 'Good grammar'
        }, ADMIN_TOKEN);
        Q_TEXT_ID = q4.data.id;

        // 4. Create Exam
        fileLog('4. Creating Exam...');
        const examRes = await request('POST', '/api/exams', {
            courseId: COURSE_ID,
            title: 'QTypes Exam',
            timeLimitMinutes: 60
        }, ADMIN_TOKEN);
        EXAM_ID = examRes.data.id;

        // 5. Add Questions
        fileLog('5. Adding Questions...');
        await request('POST', `/api/exams/${EXAM_ID}/questions`, { qbankQuestionId: Q_MCQ_ID, points: 10 }, ADMIN_TOKEN);
        await request('POST', `/api/exams/${EXAM_ID}/questions`, { qbankQuestionId: Q_TF_ID, points: 10 }, ADMIN_TOKEN);
        await request('POST', `/api/exams/${EXAM_ID}/questions`, { qbankQuestionId: Q_CALC_ID, points: 10 }, ADMIN_TOKEN);
        await request('POST', `/api/exams/${EXAM_ID}/questions`, { qbankQuestionId: Q_TEXT_ID, points: 10 }, ADMIN_TOKEN);

        // 6. Publish
        await request('PATCH', `/api/exams/${EXAM_ID}`, { status: 'published' }, ADMIN_TOKEN);

        // 7. Student Setup
        fileLog('7. Student Setup...');
        const studentEmail = `s${Date.now()}@test.com`;

        // Login creates user via dev-login upsert
        const studentLogin = await request('POST', '/api/auth/dev-login', { email: studentEmail, role: 'student' });
        STUDENT_TOKEN = studentLogin.token || studentLogin.data.token;

        const meRes = await request('GET', '/api/auth/me', null, STUDENT_TOKEN);
        STUDENT_ID = meRes.data.id;

        await request('POST', `/api/courses/${COURSE_ID}/enroll`, { email: studentEmail, roleInCourse: 'student' }, ADMIN_TOKEN);

        // 8. Take Exam
        fileLog('8. Taking Exam...');
        await request('POST', `/api/exams/${EXAM_ID}/start`, {}, STUDENT_TOKEN);

        // Submit Answers
        // MCQ: 'a' (Correct)
        // TF: 'true' (Correct)
        // Calc: '20' (Correct string)
        // Text: 'My Essay' (Manual)
        const answers = {
            [Q_MCQ_ID]: 'a',
            [Q_TF_ID]: 'true',
            [Q_CALC_ID]: '20',
            [Q_TEXT_ID]: 'My Essay'
        };

        const submitRes = await request('POST', `/api/exams/${EXAM_ID}/submit`, { answers }, STUDENT_TOKEN);
        fileLog(`Submit Result: Score=${submitRes.data.score}, Max=${submitRes.data.maxScore}`);

        // 9. Verify Auto-Grade
        // Expected: 30 points (3 auto-graded correct * 10). Total max 40.
        // Pending status expected because of Text question.

        if (submitRes.data.score !== 30) {
            throw new Error(`Expected score 30, got ${submitRes.data.score}`);
        }

        fileLog('9. Auto-Grade Verified!');

        // 10. Manual Grade
        fileLog('10. Manual Grading...');

        // Get Attempt ID
        const attemptsRes = await request('GET', `/api/exams/${EXAM_ID}/attempts?studentId=${STUDENT_ID}`, null, ADMIN_TOKEN);
        const attemptId = attemptsRes.data[0].id;

        // Grade Text Question
        await request('POST', `/api/exams/attempts/${attemptId}/grade`, {
            grades: [{ questionId: Q_TEXT_ID, score: 5, feedback: 'Okay' }]
        }, ADMIN_TOKEN);

        // 11. Verify Final Score
        // Should be 30 + 5 = 35
        const finalAtt = await request('GET', `/api/exams/${EXAM_ID}/attempts/${attemptId}`, null, ADMIN_TOKEN);
        fileLog(`Final Score: ${finalAtt.data.attempt.score}`);

        if (parseFloat(finalAtt.data.attempt.score) !== 35) {
            throw new Error(`Expected final score 35, got ${finalAtt.data.attempt.score}`);
        }

        fileLog('SUCCESS: All checks passed.');

    } catch (err) {
        fileLog(`FAILURE: ${err.message}`);
        console.error(err);
        process.exit(1);
    }
}

run();
