const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: '../.env' });

const pool = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgres://lms:e1f2g3h4-9999-8888-7777-666655554444@localhost:5432/lms',
});

async function applyMigration() {
    const migrationPath = path.join(__dirname, '../../infra/core/migrations/033_add_expected_question_count_to_omr_jobs.sql');

    try {
        const sql = fs.readFileSync(migrationPath, 'utf8');
        console.log('Applying migration...');
        await pool.query(sql);
        console.log('Migration applied successfully.');
        process.exit(0);
    } catch (err) {
        console.error('Migration failed:', err);
        process.exit(1);
    } finally {
        await pool.end();
    }
}

applyMigration();
