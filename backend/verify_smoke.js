const { Client } = require('pg');
const http = require('http');

console.log('--- MILESTONE 4 SMOKE TEST ---');

// 1. Check Backend URL (Health)
const checkHealth = () => new Promise((resolve, reject) => {
    http.get('http://localhost:3000/health', (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
            if (res.statusCode === 200) {
                console.log('PASS: /health reachable', JSON.parse(data));
                resolve(true);
            } else {
                console.error('FAIL: /health status', res.statusCode);
                resolve(false);
            }
        });
    }).on('error', (e) => {
        console.error('FAIL: Connection Refused', e.message);
        resolve(false);
    });
});

// 2. Check Database via PG
const checkDB = async () => {
    const pgConfig = { connectionString: 'postgres://lms:e1f2g3h4-9999-8888-7777-666655554444@localhost:5432/lms' };
    const client = new Client(pgConfig);
    try {
        await client.connect();
        const res = await client.query("SELECT count(*) FROM courses WHERE code LIKE 'TEST_%'");
        console.log(`PASS: Database Connected. Test courses count: ${res.rows[0].count}`);
        await client.end();
        return true;
    } catch (e) {
        console.error('FAIL: Database Connection', e.message);
        return false;
    }
};

(async () => {
    const health = await checkHealth();
    if (!health) process.exit(1);

    const db = await checkDB();
    if (!db) process.exit(1);

    console.log('SMOKE TEST PASSED');
})();
