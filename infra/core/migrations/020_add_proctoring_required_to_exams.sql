-- 020_add_proctoring_required_to_exams.sql
-- Add proctoring requirement flag to exams

ALTER TABLE exams ADD COLUMN IF NOT EXISTS proctoring_required BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN exams.proctoring_required IS 'If true, students must have active proctoring session to take exam';
