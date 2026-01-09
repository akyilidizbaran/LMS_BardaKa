// Quick script to reset test user password
const bcrypt = require('bcryptjs');
const pool = require('../src/db');

async function main() {
    const hash = await bcrypt.hash('123456789', 10);
    await pool.query("UPDATE users SET password_hash = $1 WHERE email = 'student@example.com'", [hash]);
    console.log('Password updated for student@example.com');
    process.exit(0);
}
main().catch(err => { console.error(err); process.exit(1); });
