const { Client } = require('pg');
const pgConfig = { connectionString: process.env.DATABASE_URL || 'postgres://lms:e1f2g3h4-9999-8888-7777-666655554444@localhost:5432/lms' };

const DRY_RUN = process.argv.includes('--dry-run');

(async () => {
    console.log(`--- Cleanup Test Courses (${DRY_RUN ? 'DRY RUN' : 'EXECUTE'}) ---`);
    const client = new Client(pgConfig);
    try {
        await client.connect();

        // Find courses
        const res = await client.query(`
            SELECT id, code, title FROM courses 
            WHERE code LIKE 'ENROLL_%' OR code LIKE 'TEST_%' OR code LIKE 'DEMO_%'
        `);

        if (res.rows.length === 0) {
            console.log('No test courses found.');
        } else {
            console.log(`Found ${res.rows.length} courses to delete:`);
            res.rows.forEach(r => console.log(` - ${r.code} (${r.title})`));

            if (DRY_RUN) {
                console.log('Skipping delete operations (Dry Run).');
                return;
            }

            const ids = res.rows.map(r => r.id);
            const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');

            // Manual Cascade Delete
            console.log('Deleting dependencies...');

            // 1. Submissions
            const sub = await client.query(`DELETE FROM submissions WHERE assignment_id IN (SELECT id FROM assignments WHERE course_id = ANY($1))`, [ids]);
            console.log(` - Submissions deleted: ${sub.rowCount}`);

            // 2. Assignments
            const ass = await client.query(`DELETE FROM assignments WHERE course_id = ANY($1)`, [ids]);
            console.log(` - Assignments deleted: ${ass.rowCount}`);

            // 3. Materials
            const mat = await client.query(`DELETE FROM materials WHERE course_id = ANY($1)`, [ids]);
            console.log(` - Materials deleted: ${mat.rowCount}`);

            // 4. Live Sessions
            const sess = await client.query(`DELETE FROM live_sessions WHERE course_uuid = ANY($1)`, [ids]);
            console.log(` - Live Sessions deleted: ${sess.rowCount}`);

            // 5. Enrollments
            const enroll = await client.query(`DELETE FROM enrollments WHERE course_id = ANY($1)`, [ids]);
            console.log(` - Enrollments deleted: ${enroll.rowCount}`);

            // 6. Courses
            const delRes = await client.query(`DELETE FROM courses WHERE id = ANY($1)`, [ids]);
            console.log(` - Courses deleted: ${delRes.rowCount}`);

            // Verify
            const check = await client.query(`SELECT count(*) FROM courses WHERE code LIKE 'ENROLL_%'`);
            console.log(`Remaining ENROLL_% courses: ${check.rows[0].count}`);
        }
    } catch (e) {
        console.error('Cleanup Failed:', e);
    } finally {
        await client.end();
    }
})();
