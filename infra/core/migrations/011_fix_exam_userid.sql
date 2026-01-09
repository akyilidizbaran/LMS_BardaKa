-- 011_fix_exam_userid.sql
-- Remove FK constraint on exam_sessions.user_id to allow TEXT user IDs
-- without requiring a matching entry in the users table.
-- This is acceptable for a demo environment.

-- Drop the FK if it exists (idempotent)
DO $$ 
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.table_constraints 
        WHERE constraint_name = 'exam_sessions_user_id_fkey' 
        AND table_name = 'exam_sessions'
    ) THEN
        ALTER TABLE exam_sessions DROP CONSTRAINT exam_sessions_user_id_fkey;
        RAISE NOTICE 'Dropped FK exam_sessions_user_id_fkey';
    END IF;
END $$;

-- Ensure column is TEXT (should already be if migration 010 applied correctly, but just in case)
-- This handles cases where it might have been UUID previously.
DO $$
BEGIN
    -- Check current type
    IF (SELECT data_type FROM information_schema.columns WHERE table_name = 'exam_sessions' AND column_name = 'user_id') != 'text' THEN
        ALTER TABLE exam_sessions ALTER COLUMN user_id TYPE TEXT USING user_id::text;
        RAISE NOTICE 'Converted user_id to TEXT';
    END IF;
END $$;
