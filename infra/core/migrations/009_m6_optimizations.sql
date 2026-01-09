-- Optimization: Add index for browsing enrollments by course (Instructor View)
CREATE INDEX IF NOT EXISTS idx_enrollments_course_id ON enrollments(course_id);

-- Ensure Live Sessions has index (just in case)
CREATE INDEX IF NOT EXISTS idx_live_sessions_course_id ON live_sessions(course_id);
