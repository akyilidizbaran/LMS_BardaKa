-- 026_add_proctoring_to_exam_attempts.sql
-- Add proctoring metadata to exam attempts (v2)

ALTER TABLE exam_attempts
ADD COLUMN IF NOT EXISTS proctoring JSONB;

COMMENT ON COLUMN exam_attempts.proctoring IS 'Proctoring v2 metadata (id photo, video parts, events, summary)';
