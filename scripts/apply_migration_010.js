const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

// Fallback if env var missing (e.g. if running from host without full env)
const connectionString = process.env.DATABASE_URL || 'postgres://lms:postgres@localhost:5433/lms';

const pool = new Pool({
    connectionString,
});

(async () => {
    try {
        console.log('Applying Migration 010...');
        const migrationPath = path.join(__dirname, '../infra/core/migrations/010_create_exam_tables.sql');
        const sql = fs.readFileSync(migrationPath, 'utf8');

        await pool.query(sql);
        console.log('Migration applied successfully.');
        process.exit(0);
    } catch (e) {
        console.error('Migration failed:', e);
        process.exit(1);
    }
})();
