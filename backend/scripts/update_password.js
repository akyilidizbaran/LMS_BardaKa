const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pool = new Pool({
    user: process.env.DB_USER || 'lms',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || 'lms',
    password: process.env.DB_PASSWORD || 'lms_password',
    port: process.env.DB_PORT || 5432,
});

async function main() {
    try {
        const email = 'proctor_stu@test.com';
        const password = 'password123';
        const hashedPassword = await bcrypt.hash(password, 10);

        await pool.query('UPDATE users SET password_hash = $1 WHERE email = $2', [hashedPassword, email]);
        console.log(`Password for ${email} updated to ${password}`);
    } catch (err) {
        console.error(err);
    } finally {
        await pool.end();
    }
}

main();
