const { Client } = require('pg');
const fs = require('fs');
const path = require('path');

const connectionString = process.env.DATABASE_URL || 'postgresql://lms:password@localhost:5432/lms';
// Adjust connection string for docker internal if needed, but script usually runs from host or container with env
// If running from host against mapped port 5433: 'postgresql://lms:password@localhost:5433/lms'
// But commonly this project uses docker exec to run scripts or env vars in container.
// We will rely on default or ENV.

async function apply() {
    console.log('Applying migration 015_create_exams.sql...');
    const client = new Client({ connectionString });
    try {
        await client.connect();
        const sql = fs.readFileSync(path.join(__dirname, '015_create_exams.sql'), 'utf8');
        await client.query(sql);
        console.log('Migration applied successfully.');
    } catch (err) {
        console.error('Migration failed:', err);
        process.exit(1);
    } finally {
        await client.end();
    }
}

apply();
