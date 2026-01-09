-- 021_add_text_question_support.sql
-- Add support for text questions, manual grading, and feedback

-- 1. Add rubric to Question Bank Questions
ALTER TABLE question_bank_questions 
ADD COLUMN IF NOT EXISTS rubric TEXT;

-- 2. Add answer_text and feedback to Exam Attempt Answers
ALTER TABLE exam_attempt_answers 
ADD COLUMN IF NOT EXISTS answer_text TEXT,
ADD COLUMN IF NOT EXISTS feedback TEXT;

-- 3. Add grading_status to Exam Attempts
-- values: 'in_progress' (default implied by table creation), 'submitted', 'graded', 'pending'
-- existing status check: CHECK (status IN ('in_progress', 'submitted'))
-- We need to drop the old check and add a new one, OR just rely on app logic if safe.
-- Standard way: Drop constraint, add new.
-- Constraint name might be auto-generated. Let's find it or just ALTER COLUMN TYPE if supported or add new constraint.

DO $$ 
BEGIN
    -- Try to drop constraint if name is standard (postgres naming convention usually: table_column_check)
    -- But reliable way is strict check.
    -- For simplicity in this env, we will try to drop the specific constraint if we can guess name,
    -- or just add the new values to the CHECK if possible (not directly possible in standard SQL without dropping).
    
    -- Strategy: We will just drop the check constraint.
    -- Assuming default name "exam_attempts_status_check"
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'exam_attempts_status_check') THEN
        ALTER TABLE exam_attempts DROP CONSTRAINT exam_attempts_status_check;
    END IF;
END $$;

-- Re-add constraint with new values
ALTER TABLE exam_attempts 
ADD CONSTRAINT exam_attempts_status_check 
CHECK (status IN ('in_progress', 'submitted', 'pending_grading', 'graded'));

-- Add explicit column for grading status tracking (separate from main status if needed, but main status is cleaner for 'pending_grading')
-- "submitted" -> auto-graded immediately? OR "submitted" means done by student.
-- Plan says: attempt.grading_status. Let's add that as a separate column to keep 'status' flow simple (in_progress -> submitted).
-- This allows distinction: "Submitted by student" vs "Grading finalized by instructor".

ALTER TABLE exam_attempts
ADD COLUMN IF NOT EXISTS grading_status VARCHAR(20) DEFAULT 'graded';
-- defaults to 'graded' for backward compatibility (MCQ exams are instantly graded)

ALTER TABLE exam_attempts
ADD CONSTRAINT exam_attempts_grading_status_check
CHECK (grading_status IN ('graded', 'pending'));
