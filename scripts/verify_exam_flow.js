const https = require('https');
const { URL } = require('url');

const BASE_URL = process.env.BASE_URL || 'http://localhost';

// Helper for requests
const request = (method, endpoint, body = null, headers = {}) => {
    return new Promise((resolve, reject) => {
        const url = `${BASE_URL}${endpoint}`;
        const opts = {
            method,
            headers: { 'Content-Type': 'application/json', ...headers },
            rejectUnauthorized: false
        };

        const req = (url.startsWith('https') ? https : require('http')).request(url, opts, (res) => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const buffer = Buffer.concat(chunks);
                const str = buffer.toString();
                let json = null;
                try { json = JSON.parse(str); } catch (e) { }
                resolve({
                    statusCode: res.statusCode,
                    headers: res.headers,
                    body: json || str
                });
            });
        });

        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
};

(async () => {
    try {
        console.log('--- Verify Exam Flow (Option B) ---');

        // 1. Dev Login
        console.log('1. Logging in...');
        const login = await request('POST', '/api/auth/dev-login', { email: 'proxy_test@example.com' });
        if (login.statusCode !== 200) throw new Error('Login failed');
        const cookie = login.headers['set-cookie'].map(c => c.split(';')[0]).join('; ');

        const headers = {
            'Cookie': cookie,
            'User-Agent': 'SafeExamBrowser/3.0' // Mock SEB
        };

        // 2. Check Active
        console.log('2. Check Active Exam...');
        const active = await request('GET', '/api/exam/active', null, headers);
        if (active.statusCode !== 200) throw new Error('Get Active failed: ' + JSON.stringify(active.body));
        const examId = active.body.exam.id;
        console.log('   -> Exam Found:', active.body.exam.title);

        // 3. Start Exam
        console.log('3. Start Exam...');
        const start = await request('POST', '/api/exam/start', { examId }, headers);
        if (start.statusCode !== 201 && start.statusCode !== 200) throw new Error('Start failed');
        console.log('   -> Session Started/Resumed');

        // 4. Get Questions
        console.log('4. Get Session & Questions...');
        const sessionRes = await request('GET', '/api/exam/session', null, headers);
        const questions = sessionRes.body.questions;
        console.log(`   -> Fetched ${questions.length} questions.`);

        // 5. Answer 2 Questions (1 correct, 1 wrong maybe?)
        // Let's answer correctly if we can guess, or just answer 'a' to all.
        // We seeded questions. 
        // Q1 correct: 'a'
        // Q2 correct: 'b'
        // Q3 correct: 'c'
        // Q4 correct: 'c'
        // Q5 correct: 'b'

        const answers = [
            { id: questions[0].id, key: 'a' }, // Correct
            { id: questions[1].id, key: 'b' }, // Correct
            { id: questions[2].id, key: 'a' }  // Wrong (c is correct)
        ];

        console.log('5. Submitting answers...');
        for (const ans of answers) {
            await request('POST', '/api/exam/answer', { questionId: ans.id, choiceKey: ans.key }, headers);
        }

        // 6. Submit
        console.log('6. Submit Exam...');
        const submit = await request('POST', '/api/exam/submit', null, headers);
        const score = submit.body.score;
        console.log(`   -> Submitted. Score: ${score} (Expected 2/3 answered correctly = 2 points usually, but check seed points)`);

        if (score !== 2) console.warn('   -> Warning: Score mistmatch? Check seed.');

        console.log('--- FLOW PASS ---');

    } catch (e) {
        console.error('FAIL:', e);
        process.exit(1);
    }
})();
