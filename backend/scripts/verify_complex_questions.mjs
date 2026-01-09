/**
 * verify_complex_questions.mjs
 * 
 * End-to-end verification for ORDERING, FILL_BLANKS, and HOTSPOT question types.
 * Creates questions, adds them to an exam, submits correct answers, and verifies scores.
 */

const API_BASE = process.env.API_BASE || 'http://localhost:3000';

// Helper to make authenticated requests
let cookies = '';

async function fetchAPI(path, options = {}) {
    const res = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            'Cookie': cookies,
            ...(options.headers || {})
        }
    });

    // Capture set-cookie headers
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) {
        cookies = setCookie.split(',').map(c => c.split(';')[0]).join('; ');
    }

    return res;
}

async function login() {
    console.log('🔐 Logging in as admin...');
    const res = await fetchAPI('/api/auth/dev-login', {
        method: 'POST',
        body: JSON.stringify({ email: 'admin@test.com', role: 'admin' })
    });

    if (!res.ok) {
        throw new Error('Login failed: ' + await res.text());
    }
    console.log('✅ Login successful');
}

async function loginStudent() {
    console.log('🔐 Logging in as student...');
    cookies = ''; // Clear cookies
    const res = await fetchAPI('/api/auth/dev-login', {
        method: 'POST',
        body: JSON.stringify({ email: 'student@test.com', role: 'student' })
    });

    if (!res.ok) {
        throw new Error('Student login failed: ' + await res.text());
    }
    console.log('✅ Student Login successful');
}

async function createQuestion(payload) {
    console.log('Sending payload:', JSON.stringify(payload, null, 2));
    const res = await fetchAPI('/api/qbank/questions', {
        method: 'POST',
        body: JSON.stringify(payload)
    });

    if (!res.ok) {
        const err = await res.json();
        console.error('Full error response:', JSON.stringify(err, null, 2));
        throw new Error(`Create question failed: ${err.error}`);
    }

    return res.json();
}

async function enrollStudent(courseId) {
    console.log('🧑‍🎓 Enrolling student...');
    const res = await fetchAPI(`/api/courses/${courseId}/enroll`, {
        method: 'POST',
        body: JSON.stringify({ email: 'student@test.com', roleInCourse: 'student' })
    });
    if (!res.ok) {
        throw new Error('Enroll failed: ' + await res.text());
    }
    console.log('✅ Student enrolled');
}

async function createCourse() {
    console.log('📚 Creating test course...');
    const res = await fetchAPI('/api/courses', {
        method: 'POST',
        body: JSON.stringify({ code: `VERIFY-${Date.now()}`, title: 'Complex Questions Verification' })
    });

    if (!res.ok) {
        const err = await res.json();
        throw new Error(`Create course failed: ${JSON.stringify(err)}`);
    }

    return res.json();
}

async function createExam(courseId, questionIds) {
    console.log('📝 Creating exam with questions...');
    const res = await fetchAPI('/api/exams', {
        method: 'POST',
        body: JSON.stringify({
            courseId,
            title: 'Complex Questions Test Exam',
            duration: 60,
            questions: questionIds.map((id, idx) => ({ qbankQuestionId: id, order: idx, points: 10 }))
        })
    });

    if (!res.ok) {
        const err = await res.json();
        throw new Error(`Create exam failed: ${JSON.stringify(err)}`);
    }

    return res.json();
}

async function publishExam(examId) {
    console.log('📢 Publishing exam...');
    const res = await fetchAPI(`/api/exams/${examId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'published' })
    });

    if (!res.ok) {
        throw new Error('Publish exam failed: ' + await res.text());
    }
    console.log('✅ Exam published');
}

async function startExam(examId) {
    const res = await fetchAPI(`/api/exams/${examId}/start`, { method: 'POST' });
    if (!res.ok) {
        const err = await res.json();
        throw new Error(`Start exam failed: ${JSON.stringify(err)}`);
    }
    return res.json();
}

async function submitExam(examId, answers) {
    const res = await fetchAPI(`/api/exams/${examId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers })
    });

    if (!res.ok) {
        const err = await res.json();
        throw new Error(`Submit exam failed: ${JSON.stringify(err)}`);
    }

    return res.json();
}

async function getResult(examId) {
    const res = await fetchAPI(`/api/exams/${examId}/result`);
    if (!res.ok) {
        throw new Error('Get result failed');
    }
    return res.json();
}

async function main() {
    console.log('\n🧪 COMPLEX QUESTION TYPES VERIFICATION\n');
    console.log('='.repeat(50));

    try {
        await login();

        // 1. Create ORDERING question (use key as ID for compatibility)
        console.log('\n📌 Creating ORDERING question...');
        const orderingQ = await createQuestion({
            prompt: 'Put these numbers in ascending order',
            type: 'ordering',
            choices: [
                { key: 'num1', text: 'One' },
                { key: 'num2', text: 'Two' },
                { key: 'num3', text: 'Three' }
            ],
            correctKey: { order: ['num1', 'num2', 'num3'] },
            difficulty: 'medium'
        });
        console.log('✅ ORDERING question created:', orderingQ.id);

        // 2. Create FILL_BLANKS question (no choices needed)
        console.log('\n📌 Creating FILL_BLANKS question...');
        const fillBlanksQ = await createQuestion({
            prompt: 'Fill in the blanks',
            type: 'fill_blanks',
            config: { template: 'The capital of {{0}} is {{1}}.' },
            correctKey: {
                blanks: [
                    { index: 0, acceptable: ['France', 'france'] },
                    { index: 1, acceptable: ['Paris', 'paris'] }
                ]
            },
            difficulty: 'easy'
        });
        console.log('✅ FILL_BLANKS question created:', fillBlanksQ.id);

        // 3. Create HOTSPOT question (no choices needed)
        console.log('\n📌 Creating HOTSPOT question...');
        const hotspotQ = await createQuestion({
            prompt: 'Click on the center of the image',
            type: 'hotspot',
            config: { imageUrl: 'https://via.placeholder.com/400x300' },
            correctKey: { area: { type: 'rect', x: 0.3, y: 0.3, w: 0.4, h: 0.4 } },
            difficulty: 'medium'
        });
        console.log('✅ HOTSPOT question created:', hotspotQ.id);

        // 4. Create course and exam
        const course = await createCourse();
        console.log('✅ Course created:', course.id);

        const exam = await createExam(course.id, [orderingQ.id, fillBlanksQ.id, hotspotQ.id]);
        console.log('✅ Exam created:', exam.id);

        // 5. Enroll Student & Start Exam
        await publishExam(exam.id);
        await enrollStudent(course.id);

        // Switch to student
        await loginStudent();
        console.log('\n🚀 Starting exam...');
        await startExam(exam.id);
        console.log('✅ Exam started');

        // 6. Submit correct answers
        console.log('\n📤 Submitting correct answers...');
        const answers = {
            [orderingQ.id]: ['num1', 'num2', 'num3'],  // Correct order
            [fillBlanksQ.id]: { '0': 'France', '1': 'Paris' },  // Correct blanks
            [hotspotQ.id]: { x: 0.5, y: 0.5 }  // Center of the rect (within bounds)
        };

        await submitExam(exam.id, answers);
        console.log('✅ Exam submitted');

        // 7. Get and verify result
        console.log('\n📊 Checking results...');
        const result = await getResult(exam.id);

        console.log('\n' + '='.repeat(50));
        console.log('RESULTS:');
        console.log('='.repeat(50));
        console.log(`Total Score: ${result.score} / ${result.maxScore}`);
        console.log(`Percentage: ${((result.score / result.maxScore) * 100).toFixed(1)}%`);

        if (result.score === result.maxScore) {
            console.log('\n✅ ALL TESTS PASSED! Score is 100%');
            process.exit(0);
        } else {
            console.log('\n⚠️  Score is not 100%. Some answers may not have been graded correctly.');
            console.log('Details:', JSON.stringify(result, null, 2));
            process.exit(1);
        }

    } catch (error) {
        console.error('\n❌ VERIFICATION FAILED:', error.message);
        process.exit(1);
    }
}

main();
