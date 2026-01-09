const { Pool } = require('pg');
const { v4: uuidv4 } = require('uuid');
const path = require('path');

// Load environment
require('dotenv').config({ path: path.join(__dirname, '../backend/src/.env') }); // Try local first
// Fallback for Docker context
const DB_URL = process.env.DATABASE_URL || 'postgres://lms:postgres@localhost:5432/lms';

if (process.env.SEED_DEMO !== 'true') {
    console.log('Skipping Seed: SEED_DEMO not set to "true".');
    process.exit(0);
}

const pool = new Pool({ connectionString: DB_URL });

(async () => {
    try {
        console.log('--- SEEDING DEMO DATA ---');

        // 1. Users
        const users = [
            { email: 'admin@example.com', role: 'admin', name: 'Admin User' },
            { email: 'instructor@example.com', role: 'student', name: 'Instructor User' }, // Will upgrade via course enrollment
            { email: 'student@example.com', role: 'student', name: 'Student User' },
        ];

        for (const u of users) {
            // Upsert
            const res = await pool.query(
                `INSERT INTO users (id, email, name, role, provider, provider_sub)
                 VALUES ($1, $2, $3, $4, 'demo', $5)
                 ON CONFLICT (email) DO UPDATE SET role = $4
                 RETURNING id`,
                [uuidv4(), u.email, u.name, u.role, uuidv4()]
            );
            u.id = res.rows[0].id; // Store ID
            console.log(`User seeded: ${u.email} (${u.role})`);
        }

        // 2. Course
        const courseCode = 'DEMO101';
        const instructor = users.find(u => u.email === 'instructor@example.com');

        let courseId;
        const cRes = await pool.query('SELECT id FROM courses WHERE code = $1', [courseCode]);
        if (cRes.rows.length > 0) {
            courseId = cRes.rows[0].id;
            console.log('Course exists:', courseCode);
        } else {
            console.log('Creating Course:', courseCode);
            // Created by Admin (or anyone really, schema allows refs)
            const admin = users.find(u => u.email === 'admin@example.com');
            const res = await pool.query(
                'INSERT INTO courses (id, code, title, created_by) VALUES ($1, $2, $3, $4) RETURNING id',
                [uuidv4(), courseCode, 'Demo Course 101', admin.id]
            );
            courseId = res.rows[0].id;
        }

        // 3. Enrollment: Instructor
        await pool.query(
            `INSERT INTO enrollments (user_id, course_id, role_in_course)
             VALUES ($1, $2, 'instructor')
             ON CONFLICT (user_id, course_id) DO UPDATE SET role_in_course = 'instructor'`,
            [instructor.id, courseId]
        );
        console.log('Enrolled Instructor');

        // 4. Enrollment: Student
        const student = users.find(u => u.email === 'student@example.com');
        await pool.query(
            `INSERT INTO enrollments (user_id, course_id, role_in_course)
             VALUES ($1, $2, 'student')
             ON CONFLICT (user_id, course_id) DO NOTHING`,
            [student.id, courseId]
        );
        console.log('Enrolled Student');

        console.log('--- SEED COMPLETE ---');
        process.exit(0);

    } catch (e) {
        console.error('Seed Failed:', e);
        process.exit(1);
    }
})();
