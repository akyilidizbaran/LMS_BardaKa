-- 027_create_answer_drafts.sql
-- Draft answers storage for mobile autosave

CREATE TABLE IF NOT EXISTS exam_answer_drafts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    attempt_id UUID NOT NULL REFERENCES exam_attempts(id) ON DELETE CASCADE,
    question_id UUID NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    value JSONB,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (attempt_id, question_id)
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_drafts_attempt ON exam_answer_drafts(attempt_id);
CREATE INDEX IF NOT EXISTS idx_drafts_attempt_updated ON exam_answer_drafts(attempt_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_drafts_user ON exam_answer_drafts(user_id);

COMMENT ON TABLE exam_answer_drafts IS 'Autosaved answer drafts for mobile exam taking';
