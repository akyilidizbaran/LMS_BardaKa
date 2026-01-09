// const fetch = require('node-fetch'); // Using native fetch

const API_BASE = 'http://localhost:3000/api';
let INSTRUCTOR_TOKEN = '';
let STUDENT_TOKEN = '';
let INSTRUCTOR_ID = '';
let STUDENT_ID = '';
let COURSE_ID = ''; // Will fetch content

async function login(email, role) {
    const res = await fetch(`${API_BASE}/auth/dev-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, role })
    });
    if (!res.ok) throw new Error(`Login failed for ${email}`);
    const data = await res.json();
    return data; // { user, accessToken }
}

async function run() {
    try {
        console.log('1. Logging in...');
        const instructor = await login('instructor@example.com', 'instructor');
        INSTRUCTOR_TOKEN = instructor.accessToken;
        INSTRUCTOR_ID = instructor.user.id;
        console.log('Instructor logged in.');

        const student = await login('student@example.com', 'student');
        STUDENT_TOKEN = student.accessToken;
        STUDENT_ID = student.user.id;
        console.log('Student logged in.');

        // Get a course
        const coursesRes = await fetch(`${API_BASE}/courses`, {
            headers: { 'Authorization': `Bearer ${INSTRUCTOR_TOKEN}` }
        });
        const courses = await coursesRes.json();
        if (courses.length === 0) throw new Error('No courses found');
        COURSE_ID = courses[0].id;
        console.log(`Using Course: ${courses[0].code}`);

        // 2. Create Matching Question
        console.log('2. Creating Matching Question...');
        const qRes = await fetch(`${API_BASE}/qbank/questions`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${INSTRUCTOR_TOKEN}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                prompt: "Match test",
                type: "matching",
                choices: [
                    { left: "A", right: "1" },
                    { left: "B", right: "2" }
                ],
                // correctKey normalization logic is in Frontend, but we are mimicking API call.
                // The frontend sends correctKey: { pairs: [...] }
                correctKey: { pairs: [{ left: "A", right: "1" }, { left: "B", right: "2" }] }
            })
        });
        if (!qRes.ok) throw new Error('Failed to create question: ' + await qRes.text());
        const question = await qRes.json();
        console.log('Question Created:', question.id);

        // 3. Create Exam
        console.log('3. Creating Exam...');
        const examRes = await fetch(`${API_BASE}/exams`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${INSTRUCTOR_TOKEN}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                courseId: COURSE_ID,
                title: "Matching Script Test",
                timeLimitMinutes: 10
            })
        });
        if (!examRes.ok) throw new Error('Failed to create exam');
        const exam = await examRes.json();
        console.log('Exam Created:', exam.id);

        // 4. Add Question to Exam
        console.log('4. Adding Question...');
        await fetch(`${API_BASE}/exams/${exam.id}/questions`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${INSTRUCTOR_TOKEN}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                qbankQuestionId: question.id,
                points: 10
            })
        });

        // 5. Publish Exam
        console.log('5. Publishing Exam...');
        await fetch(`${API_BASE}/exams/${exam.id}`, {
            method: 'PATCH',
            headers: {
                'Authorization': `Bearer ${INSTRUCTOR_TOKEN}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ status: 'published' })
        });

        // 6. Student Start Exam
        console.log('6. Student Starting Exam...');
        // First check access (ensure enrollment) - assuming student is enrolled in first course available to instructor or public logic?
        // If not enrolled, this might fail. We'll see.

        const startRes = await fetch(`${API_BASE}/exams/${exam.id}/start`, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${STUDENT_TOKEN}` }
        });
        if (!startRes.ok) {
            // Try enrolling?
            console.log('Start failed, trying to enroll student...');
            await fetch(`${API_BASE}/courses/${courses[0].code}/enroll`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${STUDENT_TOKEN}` }
            });
            // Retry start
            const retry = await fetch(`${API_BASE}/exams/${exam.id}/start`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${STUDENT_TOKEN}` }
            });
            if (!retry.ok) throw new Error('Student cannot start exam: ' + await retry.text());
        }

        // 7. Submit Answer
        console.log('7. Submitting Correct Answer...');
        // Answer format for matching: { "A": "1", "B": "2" }
        const answers = {
            [question.id]: { "A": "1", "B": "2" }
        };

        const submitRes = await fetch(`${API_BASE}/exams/${exam.id}/submit`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${STUDENT_TOKEN}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ answers })
        });
        if (!submitRes.ok) throw new Error('Submit failed: ' + await submitRes.text());
        const result = await submitRes.json();

        console.log('8. Result:', JSON.stringify(result, null, 2));

        if (result.score === 10 && result.maxScore === 10) {
            console.log('SUCCESS: Grading is correct (10/10)!');
        } else {
            console.error('FAILURE: Score mismatch.');
            process.exit(1);
        }

    } catch (e) {
        console.error('Error:', e);
        process.exit(1);
    }
}

run();
