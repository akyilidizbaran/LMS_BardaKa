
import fetch from 'node-fetch';

const API_BASE = 'http://127.0.0.1:3000/api';
let INSTRUCTOR_TOKEN = '';
let STUDENT_TOKEN = '';
let INSTRUCTOR_ID = '';
let STUDENT_ID = '';
let COURSE_ID = '';

async function login(email, role) {
    const res = await fetch(`${API_BASE}/auth/dev-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, role })
    });
    if (!res.ok) throw new Error(`Login failed for ${email}`);
    const data = await res.json();
    return data;
}

async function request(method, path, token, body = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const opts = { method, headers };
    if (body) opts.body = JSON.stringify(body);

    const res = await fetch(`${API_BASE}${path}`, opts);
    if (!res.ok) {
        const txt = await res.text();
        throw new Error(`${method} ${path} Failed: ${res.status} ${txt}`);
    }
    return res.json();
}

async function run() {
    try {
        console.log('1. Setup...');

        // 1.1 Login Admin for Setup
        const admin = await login('admin@example.com', 'admin');
        const ADMIN_TOKEN = admin.token;
        console.log('Admin logged in.');

        // 1.2 Ensure Course Exists
        let courses = await request('GET', '/courses', ADMIN_TOKEN);
        if (courses.length === 0) {
            console.log('Creating Course as Admin...');
            const newCourse = await request('POST', '/courses', ADMIN_TOKEN, {
                title: "Manual Grading Test Course",
                code: "MGT" + Date.now(),
                description: "Test"
            });
            courses = [newCourse];
        } else {
            // Ensure at least one course exists that we can use
            console.log('Courses found.');
        }

        COURSE_ID = courses[0].id;
        console.log(`Using Course: ${courses[0].code}`);

        // 1.3 Enroll Instructor
        const instructor = await login('instructor@example.com', 'instructor');
        INSTRUCTOR_TOKEN = instructor.token;
        INSTRUCTOR_ID = instructor.user.id;

        console.log('Enrolling Instructor...');
        await request('POST', `/courses/${COURSE_ID}/enroll`, ADMIN_TOKEN, {
            email: 'instructor@example.com',
            roleInCourse: 'instructor'
        });

        // 1.4 Enroll Student
        const student = await login('student@example.com', 'student');
        STUDENT_TOKEN = student.token;
        STUDENT_ID = student.user.id;
        console.log('Enrolling Student...');
        await request('POST', `/courses/${COURSE_ID}/enroll`, ADMIN_TOKEN, {
            email: 'student@example.com',
            roleInCourse: 'student'
        });

        // 2. Create Long Answer Question
        console.log('2. Creating Long Answer Question...');
        const question = await request('POST', '/qbank/questions', INSTRUCTOR_TOKEN, {
            prompt: "Describe the universe.",
            type: "long_answer", // Manual type
            choices: [], // None
            correctKey: "At least 42 words.",
            difficulty: "hard",
            rubric: "10pts for content, 5pts for style"
        });
        console.log('Question Created:', question.id);

        // 3. Create Exam
        console.log('3. Creating Exam...');
        const exam = await request('POST', '/exams', INSTRUCTOR_TOKEN, {
            courseId: COURSE_ID,
            title: "Manual Verify Exam " + Date.now(),
            timeLimitMinutes: 30
        });

        // 4. Add Question (15 points)
        await request('POST', `/exams/${exam.id}/questions`, INSTRUCTOR_TOKEN, {
            qbankQuestionId: question.id,
            points: 15
        });

        // 5. Publish
        await request('PATCH', `/exams/${exam.id}`, INSTRUCTOR_TOKEN, { status: 'published' });
        console.log('Exam Published:', exam.id);

        // 6. Student Take
        console.log('6. Student Taking Exam...');
        // Ensure enrollment
        try { await request('POST', `/courses/${courses[0].code}/enroll`, STUDENT_TOKEN); } catch (e) { }

        await request('POST', `/exams/${exam.id}/start`, STUDENT_TOKEN);

        // Submit
        const answers = {
            [question.id]: "The universe is vast and complex."
        };
        const submitRes = await request('POST', `/exams/${exam.id}/submit`, STUDENT_TOKEN, { answers });
        console.log('Student Submitted. Status:', submitRes.status);

        if (submitRes.status !== 'pending') {
            throw new Error(`Expected pending status, got ${submitRes.status}`);
        }

        // 7. Check "Needs Grading" list
        console.log('7. Checking Pending List...');
        const pendingList = await request('GET', '/exams/attempts/pending-grading', INSTRUCTOR_TOKEN);
        const pendingItem = pendingList.find(a => a.exam_id === exam.id && a.student_id === STUDENT_ID);

        if (!pendingItem) {
            throw new Error('Attempt not found in pending list!');
        }
        console.log('Found Pending Attempt:', pendingItem.attempt_id);

        // 8. Grade it
        console.log('8. Grading...');
        const grades = [
            { questionId: question.id, score: 0.8, feedback: "Good, but short." } // 80%
        ];
        // expected score: 15 * 0.8 = 12
        const gradeRes = await request('POST', `/exams/attempts/${pendingItem.attempt_id}/grade`, INSTRUCTOR_TOKEN, { grades });
        console.log('Grading Result:', gradeRes);

        if (gradeRes.totalScore !== 12) {
            throw new Error(`Expected score 12, got ${gradeRes.totalScore}`);
        }

        // 9. Verify it's gone from Pending List
        console.log('9. Verifying Removal from Pending...');
        const newPendingList = await request('GET', '/exams/attempts/pending-grading', INSTRUCTOR_TOKEN);
        const exists = newPendingList.find(a => a.attempt_id === pendingItem.attempt_id);
        if (exists) {
            throw new Error('Attempt still in pending list!');
        }

        console.log('SUCCESS_MANUAL_VERIFIED');

    } catch (e) {
        console.error('ERROR MESSAGE:', e.message);
        console.error('ERROR STACK:', e.stack);
        process.exit(1);
    }
}

run();
