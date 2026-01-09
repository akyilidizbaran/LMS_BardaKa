// Apply email verification migration
require('dotenv').config({ path: [__dirname + '/../.env', __dirname + '/../../secrets/app.env'] });
const db = require('../src/db');

async function migrate() {
    console.log('Applying email verification migration...');

    try {
        // Add columns
        await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified BOOLEAN DEFAULT false`);
        console.log('✓ email_verified column added');

        await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ`);
        console.log('✓ email_verified_at column added');

        // Create tokens table
        await db.query(`
            CREATE TABLE IF NOT EXISTS email_verification_tokens (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                token_hash TEXT NOT NULL UNIQUE,
                expires_at TIMESTAMPTZ NOT NULL,
                used_at TIMESTAMPTZ,
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);
        console.log('✓ email_verification_tokens table created');

        // Mark existing users as verified
        const result = await db.query(`UPDATE users SET email_verified = true WHERE email_verified IS NULL OR email_verified = false`);
        console.log(`✓ ${result.rowCount} existing users marked as verified`);

        console.log('\n✅ Migration complete!');
        process.exit(0);
    } catch (err) {
        console.error('❌ Migration failed:', err.message);
        process.exit(1);
    }
}

migrate();
