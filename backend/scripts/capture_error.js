// capture_error.js
const fs = require('fs');

async function run() {
    const payload = {
        prompt: 'Fill the blanks',
        type: 'fill_blanks',
        config: { template: 'The {{0}} of France is {{1}}.' },
        correctKey: { blanks: [{ index: 0, acceptable: ['capital'] }, { index: 1, acceptable: ['Paris'] }] }
    };

    console.log('Sending payload...');
    const res = await fetch('http://localhost:3000/api/auth/dev-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'test@test.com', role: 'instructor' })
    });
    const cookie = res.headers.get('set-cookie').split(';')[0];

    const qRes = await fetch('http://localhost:3000/api/qbank/questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cookie': cookie },
        body: JSON.stringify(payload)
    });

    const status = qRes.status;
    const text = await qRes.text();

    console.log(`Status: ${status}`);
    fs.writeFileSync('error_output.json', JSON.stringify({ status, body: text }, null, 2));
    console.log('Saved response to error_output.json');
}

run().catch(console.error);
