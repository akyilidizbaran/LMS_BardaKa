/**
 * apply_migration_012.js
 * Applies Question Bank migration (012_create_qbank_tables.sql)
 */
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const DATABASE_URL = process.env.DATABASE_URL || 'postgres://lms:lms_password@localhost:5432/lms';

(async () => {
    const pool = new Pool({ connectionString: DATABASE_URL });

    try {
        const sqlPath = path.join(__dirname, '..', 'infra', 'core', 'migrations', '012_create_qbank_tables.sql');
        const sql = fs.readFileSync(sqlPath, 'utf8');

        console.log('Applying migration 012_create_qbank_tables.sql...');
        await pool.query(sql);
        console.log('Migration 012 applied successfully!');

        // Verify tables exist
        const res = await pool.query(`
            SELECT table_name FROM information_schema.tables 
            WHERE table_schema = 'public' AND table_name LIKE 'question_bank%'
            ORDER BY table_name
        `);
        console.log('Created tables:', res.rows.map(r => r.table_name).join(', '));

        process.exit(0);
    } catch (err) {
        console.error('Migration failed:', err.message);
        process.exit(1);
    } finally {
        await pool.end();
    }
})();
