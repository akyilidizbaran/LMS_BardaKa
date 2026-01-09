-- 030_create_push_tokens.sql
-- Store Expo push tokens for mobile notifications

CREATE TABLE IF NOT EXISTS push_tokens (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    platform TEXT, -- 'ios', 'android', 'web'
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_tokens_user ON push_tokens(user_id);

COMMENT ON TABLE push_tokens IS 'Expo push notification tokens linked to users';
