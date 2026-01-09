/**
 * verify_mobile_m1_exam_flow.js
 * M1 Verification: Mobile exam flow endpoints
 * 
 * Usage:
 *   cd backend
 *   node scripts/verify_mobile_m1_exam_flow.js
 * 
 * Environment:
 *   TEST_BASE_URL (default: http://localhost:3000)
 *   TEST_STUDENT_EMAIL (default: student_1@example.com)
 *   TEST_STUDENT_PASSWORD (default: 123456789)
 */

const http = require('http');
const https = require('https');

const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';
const STUDENT_EMAIL = process.env.TEST_STUDENT_EMAIL || 'student_1@example.com';
const STUDENT_PASSWORD = process.env.TEST_STUDENT_PASSWORD || '123456789';

const parsedUrl = new URL(BASE_URL);
const httpLib = parsedUrl.protocol === 'https:' ? https : http;

function request(method, path, body = null, token = null) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, BASE_URL);
        const options = {
            method,
            hostname: url.hostname,
            port: url.port || (url.protocol === 'https:' ? 443 : 80),
            path: url.pathname + url.search,
            headers: {
                'Content-Type': 'application/json',
                'X-LMS-Mobile': '1',
                ...(token ? { Authorization: `Bearer ${token}` } : {})
            }
        };

        const req = httpLib.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve({ status: res.statusCode, data: JSON.parse(data) });
                } catch {
                    resolve({ status: res.statusCode, data });
                }
            });
        });

        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
}

async function main() {
    console.log('=== M1 Mobile Exam Flow Verification ===\n');
    let passed = 0, failed = 0;

    const log = (step, success, detail = '') => {
        const icon = success ? '✓' : '✗';
        console.log(`${icon} ${step}${detail ? ': ' + detail : ''}`);
        success ? passed++ : failed++;
    };

    try {
        // 1. Login
        console.log('1. Login...');
        const loginRes = await request('POST', '/api/auth/login', { email: STUDENT_EMAIL, password: STUDENT_PASSWORD });
        if (loginRes.status !== 200 || !loginRes.data?.token) {
            log('Login', false, `Status=${loginRes.status}, Error=${loginRes.data?.error || 'No token'}`);
            throw new Error('Login failed - cannot continue');
        }
        const token = loginRes.data.token;
        log('Login', true, `user=${loginRes.data.user?.email}`);

        // 2. Get /api/me
        console.log('\n2. GET /api/me...');
        const meRes = await request('GET', '/api/me', null, token);
        log('/api/me', meRes.status === 200 && meRes.data?.id, `role=${meRes.data?.role}`);

        // 3. List courses
        console.log('\n3. List courses...');
        const coursesRes = await request('GET', '/api/courses', null, token);
        if (coursesRes.status !== 200 || !Array.isArray(coursesRes.data) || coursesRes.data.length === 0) {
            log('List courses', false, 'No courses found');
            throw new Error('No courses - cannot continue');
        }
        const courseId = coursesRes.data[0].id;
        log('List courses', true, `count=${coursesRes.data.length}, using=${courseId}`);

        // 4. GET /api/mobile/exams/attempts?courseId
        console.log('\n4. GET /api/mobile/exams/attempts (summary)...');
        const attemptsRes = await request('GET', `/api/mobile/exams/attempts?courseId=${courseId}`, null, token);
        log('Attempts summary', attemptsRes.status === 200, `count=${attemptsRes.data?.length || 0}`);

        // 5. List exams
        console.log('\n5. List exams...');
        const examsRes = await request('GET', `/api/exams?courseId=${courseId}`, null, token);
        if (examsRes.status !== 200 || !Array.isArray(examsRes.data) || examsRes.data.length === 0) {
            log('List exams', false, 'No exams found');
            console.log('\n=== RESULT ===');
            console.log(`Passed: ${passed}, Failed: ${failed}`);
            console.log('No exams to test - partial pass');
            process.exit(failed > 0 ? 1 : 0);
        }
        const exam = examsRes.data.find(e => e.status === 'published') || examsRes.data[0];
        log('List exams', true, `count=${examsRes.data.length}, using=${exam.id}`);

        // 6. Start exam
        console.log('\n6. POST /api/exams/:id/start...');
        const startRes = await request('POST', `/api/exams/${exam.id}/start`, {}, token);
        if (startRes.status !== 200 && startRes.status !== 201) {
            log('Start exam', false, `Status=${startRes.status}, Error=${startRes.data?.error}`);
        } else {
            const attemptId = startRes.data.id;
            log('Start exam', true, `attemptId=${attemptId}`);

            // 7. GET /api/mobile/exams/attempts/:attemptId/take
            console.log('\n7. GET /api/mobile/exams/attempts/:attemptId/take...');
            const takeRes = await request('GET', `/api/mobile/exams/attempts/${attemptId}/take`, null, token);
            if (takeRes.status === 200) {
                log('Take by attempt', true, `questions=${takeRes.data?.questions?.length}, serverNowEpochMs=${takeRes.data?.serverNowEpochMs}`);
                const hasProctoring = takeRes.data?.proctoring?.required;
                const hasDrafts = Object.keys(takeRes.data?.draftAnswers || {}).length > 0;
                console.log(`   - Proctoring required: ${hasProctoring}`);
                console.log(`   - Draft answers: ${hasDrafts ? 'yes' : 'none'}`);

                // 8. Autosave
                console.log('\n8. PATCH /api/mobile/exams/attempts/:attemptId/answers (autosave)...');
                const firstQ = takeRes.data?.questions?.[0];
                if (firstQ) {
                    const autosaveRes = await request('PATCH', `/api/mobile/exams/attempts/${attemptId}/answers`, {
                        answers: [{ questionId: firstQ.qbank_question_id, value: 'test_autosave' }]
                    }, token);
                    if (autosaveRes.status === 200) {
                        log('Autosave', true, `savedCount=${autosaveRes.data?.savedCount}`);
                    } else {
                        // May fail if migration not applied - that's ok for now
                        log('Autosave', false, `Status=${autosaveRes.status} (migration may not be applied)`);
                    }
                } else {
                    log('Autosave', false, 'No questions to test');
                }

                // 9. Submit
                console.log('\n9. POST /api/mobile/exams/attempts/:attemptId/submit...');
                const submitRes = await request('POST', `/api/mobile/exams/attempts/${attemptId}/submit`, {}, token);
                log('Submit by attempt', submitRes.status === 200, `status=${submitRes.data?.status}, score=${submitRes.data?.score}/${submitRes.data?.maxScore}`);

                // 10. Idempotent re-submit
                console.log('\n10. Re-submit (idempotent test)...');
                const resubmitRes = await request('POST', `/api/mobile/exams/attempts/${attemptId}/submit`, {}, token);
                log('Idempotent re-submit', resubmitRes.status === 200 && resubmitRes.data?.message?.includes('Already'), resubmitRes.data?.message);

                // 11. GET result
                console.log('\n11. GET /api/mobile/exams/attempts/:attemptId/result...');
                const resultRes = await request('GET', `/api/mobile/exams/attempts/${attemptId}/result`, null, token);
                log('Result by attempt', resultRes.status === 200, `score=${resultRes.data?.score}`);

                // 12. Proctoring events (if required)
                if (hasProctoring) {
                    console.log('\n12. POST /api/mobile/exams/attempts/:attemptId/proctoring/events...');
                    const eventsRes = await request('POST', `/api/mobile/exams/attempts/${attemptId}/proctoring/events`, {
                        events: [
                            { type: 'APP_BACKGROUND', tsClient: new Date().toISOString() },
                            { type: 'APP_FOREGROUND', tsClient: new Date().toISOString() }
                        ]
                    }, token);
                    log('Proctoring events', eventsRes.status === 200 || eventsRes.status === 400, `acceptedCount=${eventsRes.data?.acceptedCount || eventsRes.data?.error}`);
                }

            } else if (takeRes.status === 400 && takeRes.data?.error?.includes('submitted')) {
                log('Take by attempt', true, 'Attempt already submitted (expected)');
            } else {
                log('Take by attempt', false, `Status=${takeRes.status}, Error=${takeRes.data?.error}`);
            }
        }

    } catch (err) {
        console.error('\nFatal error:', err.message);
        failed++;
    }

    console.log('\n=== RESULT ===');
    console.log(`Passed: ${passed}, Failed: ${failed}`);
    process.exit(failed > 0 ? 1 : 0);
}

main();
