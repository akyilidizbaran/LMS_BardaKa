-- 022_add_comprehensive_question_types.sql
-- Support for 12 question types by adding dynamic config and answer structure

-- 1. Add `config` JSONB to questions
-- This generic field will store type-specific configuration (e.g. choices for MCQ, pairs for Matching, tolerance for Calc)
ALTER TABLE question_bank_questions
ADD COLUMN IF NOT EXISTS config JSONB DEFAULT '{}'::jsonb;

-- 2. Add `answer_data` JSONB to exam_attempt_answers
-- This generic field will store the student's complex answer (e.g. array of ids, key-value pairs, ordered list)
ALTER TABLE exam_attempt_answers
ADD COLUMN IF NOT EXISTS answer_data JSONB DEFAULT '{}'::jsonb;

-- 3. Add indexes for jsonb columns for better performance
CREATE INDEX IF NOT EXISTS idx_qbank_questions_config ON question_bank_questions USING gin (config);
CREATE INDEX IF NOT EXISTS idx_exam_attempt_answers_data ON exam_attempt_answers USING gin (answer_data);
