// Apply 2FA migration
require('dotenv').config({ path: [__dirname + '/../.env', __dirname + '/../../secrets/app.env'] });
const db = require('../src/db');

async function migrate() {
    console.log('Applying 2FA migration...');

    try {
        await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT`);
        console.log('✓ totp_secret column added');

        await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN DEFAULT false`);
        console.log('✓ totp_enabled column added');

        await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled_at TIMESTAMPTZ`);
        console.log('✓ totp_enabled_at column added');

        console.log('\n✅ 2FA Migration complete!');
        process.exit(0);
    } catch (err) {
        console.error('❌ Migration failed:', err.message);
        process.exit(1);
    }
}

migrate();
