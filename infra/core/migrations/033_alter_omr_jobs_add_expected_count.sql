-- Add expected_question_count to omr_jobs
-- Allows users to specify 50, 100, 150 etc. question counts

ALTER TABLE omr_jobs ADD COLUMN IF NOT EXISTS expected_question_count INT;

-- Index for filtering by expected count
CREATE INDEX IF NOT EXISTS idx_omr_jobs_expected_count ON omr_jobs(expected_question_count);
