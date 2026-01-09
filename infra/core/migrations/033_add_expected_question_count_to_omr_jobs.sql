CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE omr_jobs
ADD COLUMN IF NOT EXISTS expected_question_count INT;

ALTER TABLE omr_jobs
DROP CONSTRAINT IF EXISTS omr_jobs_expected_question_count_chk;

ALTER TABLE omr_jobs
ADD CONSTRAINT omr_jobs_expected_question_count_chk
CHECK (expected_question_count IS NULL OR (expected_question_count >= 1 AND expected_question_count <= 300));

CREATE INDEX IF NOT EXISTS idx_omr_jobs_expected_qcount
ON omr_jobs(expected_question_count);
