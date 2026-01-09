-- Adds question pools (groups) and per-attempt chosen questions for randomization
-- 1) exam_question_groups: define groups with pick_count per exam
-- 2) exam_questions.group_id: assign a question to a group
-- 3) exam_attempts.chosen_questions: store chosen exam_question ids for an attempt

-- Enable uuid if not already
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS exam_question_groups (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
    title TEXT,
    pick_count INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_exam_question_groups_exam_id ON exam_question_groups(exam_id);

ALTER TABLE exam_questions
    ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES exam_question_groups(id);

-- Store chosen exam_question ids per attempt to ensure deterministic randomization
ALTER TABLE exam_attempts
    ADD COLUMN IF NOT EXISTS chosen_questions JSONB;

COMMENT ON COLUMN exam_attempts.chosen_questions IS 'Array of exam_question ids chosen for this attempt (random pools).';
