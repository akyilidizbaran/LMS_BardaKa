-- Migration: Add cloned_from_course_id column to courses table
-- Used for tracking course copy/clone operations

ALTER TABLE courses ADD COLUMN IF NOT EXISTS cloned_from_course_id UUID REFERENCES courses(id) ON DELETE SET NULL;

COMMENT ON COLUMN courses.cloned_from_course_id IS 'Source course ID if this course was cloned';
