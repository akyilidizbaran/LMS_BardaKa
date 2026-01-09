-- 018_add_seb_required_to_exams.sql
-- Add SEB (Safe Exam Browser) requirement flag to exams

ALTER TABLE exams ADD COLUMN IF NOT EXISTS seb_required BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN exams.seb_required IS 'If true, students must use Safe Exam Browser to take this exam';
