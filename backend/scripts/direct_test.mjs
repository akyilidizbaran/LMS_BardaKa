// direct_test.mjs - Direct test with full response headers
const API_BASE = 'http://localhost:3000';

async function test() {
    console.log('Testing health endpoint...');
    const healthRes = await fetch(`${API_BASE}/health`);
    console.log('Health:', await healthRes.json());

    console.log('\nTesting login...');
    const loginRes = await fetch(`${API_BASE}/api/auth/dev-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'test@test.com', role: 'instructor' })
    });

    const setCookie = loginRes.headers.get('set-cookie');
    const cookie = setCookie ? setCookie.split(';')[0] : '';
    console.log('Login status:', loginRes.status);

    console.log('\nTesting ORDERING question creation...');
    const orderRes = await fetch(`${API_BASE}/api/qbank/questions`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Cookie': cookie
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

    console.log('ORDERING Status:', orderRes.status);
    console.log('Response Headers:');
    for (const [key, value] of orderRes.headers.entries()) {
        console.log(`  ${key}: ${value}`);
    }

    const body = await orderRes.text();
    console.log('\nResponse Body:', body);

    // Try parsing as JSON
    try {
        const json = JSON.parse(body);
        console.log('\nParsed JSON:', JSON.stringify(json, null, 2));

        // Check if there's zodError field (would be present if my updated code ran)
        if (json.zodError) {
            console.log('\n✅ Updated code is running (zodError field present)');
        } else if (json.details) {
            console.log('\n✅ Updated code is running (details field present)');
        } else {
            console.log('\n⚠️ Updated code may NOT be running (no zodError or details field)');
        }
    } catch (e) {
        console.log('Not JSON:', e.message);
    }
}

test().catch(console.error);
