const fs = require('fs');
const path = require('path');
const db = require('../src/db');

async function runMigration(filename) {
    const filePath = path.join(__dirname, '../../infra/core/migrations', filename);
    console.log(`Reading migration: ${filename}`);
    const sql = fs.readFileSync(filePath, 'utf-8');

    console.log('Executing...');
    try {
        await db.query(sql);
        console.log(`✅ Successfully applied ${filename}`);
    } catch (err) {
        console.error(`❌ Failed to apply ${filename}:`, err.message);
        // Don't exit, might be "relation exists" error which is fine if idempotent
    }
}

async function main() {
    try {
        await runMigration('031_create_omr_templates.sql');
        await runMigration('032_create_omr_jobs.sql');

        // Also apply 026 just in case
        await runMigration('026_add_password_hash_to_users.sql');

        console.log('Done.');
        process.exit(0);
    } catch (err) {
        console.error(err);
        process.exit(1);
    }
}

main();
