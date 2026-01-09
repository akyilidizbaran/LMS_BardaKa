const { Pool } = require('pg');
require('dotenv').config({ path: '../.env' }); // Adjust path to .env if needed

const pool = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgres://lms:e1f2g3h4-9999-8888-7777-666655554444@localhost:5432/lms',
});

async function verifyColumn() {
    try {
        const res = await pool.query(`
      SELECT column_name 
      FROM information_schema.columns 
      WHERE table_name='omr_jobs' AND column_name='expected_question_count'
    `);

        if (res.rows.length > 0) {
            console.log('SUCCESS: Column "expected_question_count" exists in table "omr_jobs".');
            process.exit(0);
        } else {
            console.error('FAILURE: Column "expected_question_count" DOES NOT EXIST in table "omr_jobs".');
            console.log('Run the migration script: 033_add_expected_question_count_to_omr_jobs.sql');
            process.exit(1);
        }
    } catch (err) {
        console.error('Error connecting to DB or running query:', err);
        process.exit(1);
    } finally {
        await pool.end();
    }
}

verifyColumn();
