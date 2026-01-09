// Apply e-learning standards migration
require('dotenv').config({ path: [__dirname + '/../.env', __dirname + '/../../secrets/app.env'] });
const db = require('../src/db');

async function migrate() {
    console.log('Applying e-learning standards migration...');

    try {
        // SCORM packages
        await db.query(`
            CREATE TABLE IF NOT EXISTS scorm_packages (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                title TEXT NOT NULL,
                version TEXT,
                launch_url TEXT,
                manifest JSONB,
                uploaded_by TEXT REFERENCES users(id),
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);
        console.log('✓ scorm_packages table created');

        // SCORM attempts
        await db.query(`
            CREATE TABLE IF NOT EXISTS scorm_attempts (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                package_id UUID REFERENCES scorm_packages(id) ON DELETE CASCADE,
                user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
                cmi_data JSONB DEFAULT '{}',
                created_at TIMESTAMPTZ DEFAULT NOW(),
                updated_at TIMESTAMPTZ,
                completed_at TIMESTAMPTZ
            )
        `);
        console.log('✓ scorm_attempts table created');

        // LTI tools
        await db.query(`
            CREATE TABLE IF NOT EXISTS lti_tools (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                name TEXT NOT NULL,
                description TEXT,
                client_id TEXT UNIQUE NOT NULL,
                deployment_id TEXT NOT NULL,
                platform_id TEXT,
                auth_login_url TEXT NOT NULL,
                auth_token_url TEXT NOT NULL,
                keyset_url TEXT,
                public_key TEXT,
                private_key TEXT,
                enabled BOOLEAN DEFAULT true,
                created_by TEXT REFERENCES users(id),
                created_at TIMESTAMPTZ DEFAULT NOW()
            )
        `);
        console.log('✓ lti_tools table created');

        // LTI launches
        await db.query(`
            CREATE TABLE IF NOT EXISTS lti_launches (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                tool_id UUID REFERENCES lti_tools(id) ON DELETE CASCADE,
                user_id TEXT REFERENCES users(id),
                context_id TEXT,
                resource_link_id TEXT,
                state TEXT UNIQUE,
                nonce TEXT,
                claims JSONB,
                created_at TIMESTAMPTZ DEFAULT NOW(),
                expires_at TIMESTAMPTZ
            )
        `);
        console.log('✓ lti_launches table created');

        // xAPI statements
        await db.query(`
            CREATE TABLE IF NOT EXISTS xapi_statements (
                id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
                statement_id UUID UNIQUE NOT NULL,
                actor JSONB NOT NULL,
                verb JSONB NOT NULL,
                object JSONB NOT NULL,
                result JSONB,
                context JSONB,
                timestamp TIMESTAMPTZ DEFAULT NOW(),
                stored TIMESTAMPTZ DEFAULT NOW(),
                authority JSONB
            )
        `);
        console.log('✓ xapi_statements table created');

        // xAPI activity states
        await db.query(`
            CREATE TABLE IF NOT EXISTS xapi_activity_states (
                activity_id TEXT NOT NULL,
                agent_id TEXT NOT NULL,
                state_id TEXT NOT NULL,
                state_data JSONB,
                updated_at TIMESTAMPTZ DEFAULT NOW(),
                PRIMARY KEY (activity_id, agent_id, state_id)
            )
        `);
        console.log('✓ xapi_activity_states table created');

        console.log('\n✅ E-learning standards migration complete!');
        process.exit(0);
    } catch (err) {
        console.error('❌ Migration failed:', err.message);
        process.exit(1);
    }
}

migrate();
