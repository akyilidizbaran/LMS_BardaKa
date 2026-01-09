const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const connectionString = process.env.DATABASE_URL || 'postgres://lms:postgres@localhost:5433/lms';
const pool = new Pool({ connectionString });

(async () => {
    try {
        console.log('Applying migration 011_fix_exam_userid.sql...');
        const migrationPath = path.join(__dirname, '../infra/core/migrations/011_fix_exam_userid.sql');
        const sql = fs.readFileSync(migrationPath, 'utf8');
        await pool.query(sql);
        console.log('Migration 011 applied successfully.');
        process.exit(0);
    } catch (e) {
        console.error('Migration 011 failed:', e.message);
        process.exit(1);
    }
})();
