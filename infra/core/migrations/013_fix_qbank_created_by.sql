-- 013_fix_qbank_created_by.sql
-- Fix FK constraint on created_by columns to allow user IDs that aren't in users table
-- (Similar to how exam_sessions was fixed in migration 011)

-- Drop FK on question_bank_categories.created_by
DO $$ 
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints 
        WHERE constraint_name = 'question_bank_categories_created_by_fkey' 
        AND table_name = 'question_bank_categories'
    ) THEN
        ALTER TABLE question_bank_categories DROP CONSTRAINT question_bank_categories_created_by_fkey;
        RAISE NOTICE 'Dropped FK question_bank_categories_created_by_fkey';
    END IF;
END $$;

-- Drop FK on question_bank_questions.created_by
DO $$ 
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints 
        WHERE constraint_name = 'question_bank_questions_created_by_fkey' 
        AND table_name = 'question_bank_questions'
    ) THEN
        ALTER TABLE question_bank_questions DROP CONSTRAINT question_bank_questions_created_by_fkey;
        RAISE NOTICE 'Dropped FK question_bank_questions_created_by_fkey';
    END IF;
END $$;
