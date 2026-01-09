-- 014_create_grades.sql
-- Gradebook (Not Defteri) table for storing student grades

CREATE TABLE IF NOT EXISTS grades (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    student_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL CHECK (source_type IN ('exam', 'assignment', 'manual')),
    source_id UUID NULL,  -- NULL for manual grades, references exams.id or assignments.id
    score NUMERIC NOT NULL,
    max_score NUMERIC NULL,
    feedback TEXT NULL,
    graded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Index for querying grades by course and student
CREATE INDEX IF NOT EXISTS idx_grades_course_student 
    ON grades(course_id, student_id);

-- Index for querying grades by source
CREATE INDEX IF NOT EXISTS idx_grades_source 
    ON grades(course_id, source_type, source_id);

-- Unique constraint to prevent duplicate grades for same source
-- For non-manual grades (source_id NOT NULL): unique per course+student+source_type+source_id
CREATE UNIQUE INDEX IF NOT EXISTS idx_grades_unique_source 
    ON grades(course_id, student_id, source_type, source_id) 
    WHERE source_id IS NOT NULL;

-- Index for graded_by queries
CREATE INDEX IF NOT EXISTS idx_grades_graded_by 
    ON grades(graded_by);
