-- Migration: Add SCORM and LTI support tables

-- SCORM packages table
CREATE TABLE IF NOT EXISTS scorm_packages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title TEXT NOT NULL,
    version TEXT,
    launch_url TEXT,
    manifest JSONB,
    uploaded_by TEXT REFERENCES users(id),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- SCORM attempts table (user progress/CMI data)
CREATE TABLE IF NOT EXISTS scorm_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    package_id UUID NOT NULL REFERENCES scorm_packages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cmi_data JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_scorm_attempts_package ON scorm_attempts(package_id);
CREATE INDEX IF NOT EXISTS idx_scorm_attempts_user ON scorm_attempts(user_id);

-- LTI tools table (external tools registered in our LMS)
CREATE TABLE IF NOT EXISTS lti_tools (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    description TEXT,
    client_id TEXT UNIQUE NOT NULL,
    deployment_id TEXT NOT NULL,
    platform_id TEXT, -- Our LMS URL
    auth_login_url TEXT NOT NULL,
    auth_token_url TEXT NOT NULL,
    keyset_url TEXT,
    public_key TEXT,
    private_key TEXT,
    enabled BOOLEAN DEFAULT true,
    created_by TEXT REFERENCES users(id),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- LTI launches (session tracking)
CREATE TABLE IF NOT EXISTS lti_launches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tool_id UUID REFERENCES lti_tools(id) ON DELETE CASCADE,
    user_id TEXT REFERENCES users(id),
    context_id TEXT, -- Course ID
    resource_link_id TEXT,
    state TEXT UNIQUE,
    nonce TEXT,
    claims JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    expires_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_lti_launches_state ON lti_launches(state);

-- xAPI statements table (Learning Record Store)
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
);

CREATE INDEX IF NOT EXISTS idx_xapi_actor ON xapi_statements USING GIN (actor);
CREATE INDEX IF NOT EXISTS idx_xapi_verb ON xapi_statements USING GIN (verb);
CREATE INDEX IF NOT EXISTS idx_xapi_timestamp ON xapi_statements(timestamp);

COMMENT ON TABLE scorm_packages IS 'Uploaded SCORM content packages';
COMMENT ON TABLE scorm_attempts IS 'User attempts and CMI data for SCORM packages';
COMMENT ON TABLE lti_tools IS 'LTI 1.3 external tool configurations';
COMMENT ON TABLE lti_launches IS 'LTI launch session tracking';
COMMENT ON TABLE xapi_statements IS 'xAPI Learning Record Store statements';
