// detailed_test.mjs - Test with detailed error output
const API_BASE = 'http://localhost:3000';

async function test() {
    console.log('=== DETAILED QUESTION CREATION TEST ===\n');

    // Login
    const loginRes = await fetch(`${API_BASE}/api/auth/dev-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'test@test.com', role: 'instructor' })
    });
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';
    console.log('✅ Login OK\n');

    const headers = { 'Content-Type': 'application/json', 'Cookie': cookie };

    // 1. FILL_BLANKS
    console.log('Testing FILL_BLANKS...');
    console.log('Payload:', JSON.stringify({
        prompt: 'Fill the blanks',
        type: 'fill_blanks',
        config: { template: 'The {{0}} of France is {{1}}.' },
        correctKey: { blanks: [{ index: 0, acceptable: ['capital'] }, { index: 1, acceptable: ['Paris'] }] }
    }, null, 2));

    const fillRes = await fetch(`${API_BASE}/api/qbank/questions`, {
        method: 'POST', headers,
        body: JSON.stringify({
            prompt: 'Fill the blanks',
            type: 'fill_blanks',
            config: { template: 'The {{0}} of France is {{1}}.' },
            correctKey: { blanks: [{ index: 0, acceptable: ['capital'] }, { index: 1, acceptable: ['Paris'] }] }
        })
    });

    console.log('\nFILL_BLANKS Status:', fillRes.status);
    const fillBody = await fillRes.text();
    console.log('FILL_BLANKS Response:', fillBody);

    // 2. HOTSPOT
    console.log('\n\nTesting HOTSPOT...');
    console.log('Payload:', JSON.stringify({
        prompt: 'Click the center',
        type: 'hotspot',
        config: { imageUrl: 'https://example.com/img.jpg' },
        correctKey: { area: { type: 'rect', x: 0.3, y: 0.3, w: 0.4, h: 0.4 } }
    }, null, 2));

    const hotRes = await fetch(`${API_BASE}/api/qbank/questions`, {
        method: 'POST', headers,
        body: JSON.stringify({
            prompt: 'Click the center',
            type: 'hotspot',
            config: { imageUrl: 'https://example.com/img.jpg' },
            correctKey: { area: { type: 'rect', x: 0.3, y: 0.3, w: 0.4, h: 0.4 } }
        })
    });

    console.log('\nHOTSPOT Status:', hotRes.status);
    const hotBody = await hotRes.text();
    console.log('HOTSPOT Response:', hotBody);
}

test().catch(console.error);
