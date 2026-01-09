// question_only_test.mjs - Test ONLY question creation
const API_BASE = 'http://localhost:3000';

async function test() {
    console.log('=== QUESTION CREATION TEST ===\n');

    // Login
    const loginRes = await fetch(`${API_BASE}/api/auth/dev-login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'test@test.com', role: 'instructor' })
    });
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] || '';
    console.log('✅ Login OK');

    const headers = { 'Content-Type': 'application/json', 'Cookie': cookie };

    // 1. MCQ (baseline)
    console.log('\n1. Testing MCQ...');
    const mcqRes = await fetch(`${API_BASE}/api/qbank/questions`, {
        method: 'POST', headers,
        body: JSON.stringify({
            prompt: 'MCQ Test?',
            type: 'mcq',
            choices: [{ key: 'A', text: 'Wrong' }, { key: 'B', text: 'Right' }],
            correctKey: 'B'
        })
    });
    console.log('MCQ:', mcqRes.status, mcqRes.status === 201 ? '✅' : '❌');
    if (mcqRes.status !== 201) console.log(await mcqRes.text());

    // 2. ORDERING
    console.log('\n2. Testing ORDERING...');
    const orderRes = await fetch(`${API_BASE}/api/qbank/questions`, {
        method: 'POST', headers,
        body: JSON.stringify({
            prompt: 'Order these items',
            type: 'ordering',
            choices: [{ key: 'a', text: 'First' }, { key: 'b', text: 'Second' }],
            correctKey: { order: ['a', 'b'] }
        })
    });
    console.log('ORDERING:', orderRes.status, orderRes.status === 201 ? '✅' : '❌');
    if (orderRes.status !== 201) console.log(await orderRes.text());

    // 3. FILL_BLANKS
    console.log('\n3. Testing FILL_BLANKS...');
    const fillRes = await fetch(`${API_BASE}/api/qbank/questions`, {
        method: 'POST', headers,
        body: JSON.stringify({
            prompt: 'Fill the blanks',
            type: 'fill_blanks',
            config: { template: 'The {{0}} of France is {{1}}.' },
            correctKey: { blanks: [{ index: 0, acceptable: ['capital'] }, { index: 1, acceptable: ['Paris'] }] }
        })
    });
    console.log('FILL_BLANKS:', fillRes.status, fillRes.status === 201 ? '✅' : '❌');
    if (fillRes.status !== 201) console.log(await fillRes.text());

    // 4. HOTSPOT
    console.log('\n4. Testing HOTSPOT...');
    const hotRes = await fetch(`${API_BASE}/api/qbank/questions`, {
        method: 'POST', headers,
        body: JSON.stringify({
            prompt: 'Click the center',
            type: 'hotspot',
            config: { imageUrl: 'https://example.com/img.jpg' },
            correctKey: { area: { type: 'rect', x: 0.3, y: 0.3, w: 0.4, h: 0.4 } }
        })
    });
    console.log('HOTSPOT:', hotRes.status, hotRes.status === 201 ? '✅' : '❌');
    if (hotRes.status !== 201) console.log(await hotRes.text());

    console.log('\n=== TEST COMPLETE ===');
}

test().catch(console.error);
