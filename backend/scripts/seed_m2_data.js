/**
 * seed_m2_data.js
 * Adds a dummy material and enrolls test student
 */
const { Pool } = require('pg');

const pool = new Pool({
    user: process.env.DB_USER || 'lms',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || 'lms',
    password: process.env.DB_PASSWORD || 'lms_password',
    port: process.env.DB_PORT || 5432,
});

async function main() {
    try {
        console.log('Connecting to DB...');

        // 1. Get test student
        const studentRes = await pool.query("SELECT id FROM users WHERE email = 'student@example.com'");
        if (studentRes.rows.length === 0) {
            console.error('Test student not found');
            process.exit(1);
        }
        const studentId = studentRes.rows[0].id;

        // 2. Get first course
        const courses = await pool.query('SELECT id, created_by, title FROM courses LIMIT 1');
        if (courses.rows.length === 0) {
            console.error('No courses found!');
            process.exit(1);
        }
        const course = courses.rows[0];
        console.log(`Found course: ${course.title}`);

        // 3. Ensure enrollment
        await pool.query(`
            INSERT INTO enrollments (user_id, course_id, role_in_course)
            VALUES ($1, $2, 'student')
            ON CONFLICT (user_id, course_id) DO NOTHING
        `, [studentId, course.id]);
        console.log('Student enrolled.');

        // 4. Ensure material exists
        const existing = await pool.query('SELECT id FROM materials WHERE course_id = $1 AND title = $2', [course.id, 'M2 Test PDF']);
        if (existing.rows.length === 0) {
            await pool.query(`
                INSERT INTO materials (course_id, title, kind, url, created_by)
                VALUES ($1, $2, $3, $4, $5)
            `, [
                course.id,
                'M2 Test PDF',
                'file',
                'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
                course.created_by
            ]);
            console.log('Material created.');
        } else {
            console.log('Material already exists.');
        }

    } catch (err) {
        console.error('Seeding failed:', err);
        process.exit(1);
    } finally {
        await pool.end();
    }
}

main();
