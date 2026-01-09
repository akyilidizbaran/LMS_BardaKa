// simple_test.mjs - Minimal test to debug validation error
const API_BASE = 'http://localhost:3000';

async function test() {
    console.log('1. Testing login...');
    const loginRes = await fetch(`${API_BASE}/api/auth/dev-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'test@test.com', role: 'instructor' })
    });

    if (!loginRes.ok) {
        console.log('Login failed:', await loginRes.text());
        return;
    }

    const setCookie = loginRes.headers.get('set-cookie');
    console.log('Login OK. Cookie:', setCookie ? setCookie.substring(0, 50) + '...' : 'NONE');

    console.log('\n2. Testing simple MCQ question...');
    const mcqRes = await fetch(`${API_BASE}/api/qbank/questions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Cookie': setCookie ? setCookie.split(';')[0] : ''
        },
        body: JSON.stringify({
            prompt: 'What is 2+2?',
            type: 'mcq',
            choices: [
                { key: 'A', text: '3' },
                { key: 'B', text: '4' }
            ],
            correctKey: 'B'
        })
    });

    console.log('MCQ Response Status:', mcqRes.status);
    const mcqBody = await mcqRes.json();
    console.log('MCQ Response Body:', JSON.stringify(mcqBody, null, 2));

    if (mcqRes.ok) {
        console.log('\n✅ MCQ question created! Now testing ORDERING...');

        const orderRes = await fetch(`${API_BASE}/api/qbank/questions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Cookie': setCookie ? setCookie.split(';')[0] : ''
            },
            body: JSON.stringify({
                prompt: 'Order these',
                type: 'ordering',
                choices: [
                    { key: 'a', text: 'First' },
                    { key: 'b', text: 'Second' }
                ],
                correctKey: { order: ['a', 'b'] }
            })
        });

        console.log('ORDERING Response Status:', orderRes.status);
        console.log('ORDERING Response:', JSON.stringify(await orderRes.json(), null, 2));
    }
}

test().catch(console.error);
