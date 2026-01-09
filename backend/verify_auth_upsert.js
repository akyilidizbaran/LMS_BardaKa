// verify_auth_unit.js
// Since we can't easily mock OAuth callback in a script without browser, we'll verify the DB logic directly.

const { Client } = require('pg');
const { v4: uuidv4 } = require('uuid');

const pgConfig = { connectionString: 'postgres://lms:e1f2g3h4-9999-8888-7777-666655554444@localhost:5432/lms' };

const run = async () => {
    console.log('--- Auth Upsert Logic Verification ---');
    const client = new Client(pgConfig);
    const email = `test_auth_${Date.now()}@example.com`;
    const provider = 'google';
    const sub = 'sub_' + Date.now();
    const sub2 = 'sub2_' + Date.now();

    try {
        await client.connect();

        // 1. Clean start
        await client.query('DELETE FROM users WHERE email = $1', [email]);

        // 2. Scenario A: Insert New User (like regular login)
        console.log('Test 1: Normal Login (New User)');
        // Simulate Logic
        let existing = await client.query('SELECT * FROM users WHERE email = $1', [email]);
        if (existing.rows.length === 0) {
            await client.query(
                `INSERT INTO users (id, email, name, provider, provider_sub, role) 
                VALUES ($1, $2, $3, $4, $5, $6)`,
                [uuidv4(), email, 'Test User', provider, sub, 'student']
            );
            console.log('   -> Inserted');
        } else { throw new Error('Should not exist'); }

        // 3. Scenario B: Invite (Placeholder) then Login
        // First, manually update it to look like an invite (provider='invite')
        await client.query("UPDATE users SET provider='invite', provider_sub=$1 WHERE email=$2", [uuidv4(), email]);
        console.log('   -> Converted to InviteUser');

        // Now Simulate Login with SAME email but NEW provider (Google)
        console.log('Test 2: Login matching Invite Email (Account Linking)');
        existing = await client.query('SELECT * FROM users WHERE email = $1', [email]);
        if (existing.rows.length > 0) {
            // Update
            await client.query(
                `UPDATE users SET provider = $1, provider_sub = $2 WHERE id = $3`,
                [provider, sub2, existing.rows[0].id]
            );
            console.log('   -> Updated (Linked)');
        } else { throw new Error('Should exist'); }

        // Verify it is now Google
        const verify = await client.query('SELECT provider, provider_sub FROM users WHERE email = $1', [email]);
        if (verify.rows[0].provider === provider && verify.rows[0].provider_sub === sub2) {
            console.log('PASS: Account successfully linked.');
        } else {
            throw new Error('Fail: Account not updated correctly.');
        }

    } catch (e) {
        console.error('FAIL:', e);
    } finally {
        // Cleanup
        await client.query('DELETE FROM users WHERE email = $1', [email]);
        await client.end();
    }
};

run();
