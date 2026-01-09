-- 036_create_prerequisites.sql
-- Prerequisites system for courses and exams

-- Course completion tracking (needed for prerequisite checks)
CREATE TABLE IF NOT EXISTS course_completions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    completed_at TIMESTAMPTZ DEFAULT NOW(),
    completed_by TEXT REFERENCES users(id), -- instructor who marked as complete, NULL if auto
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (user_id, course_id)
);

CREATE INDEX IF NOT EXISTS idx_course_completions_user ON course_completions(user_id);
CREATE INDEX IF NOT EXISTS idx_course_completions_course ON course_completions(course_id);

-- Prerequisites table
CREATE TABLE IF NOT EXISTS prerequisites (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_type TEXT NOT NULL CHECK (target_type IN ('course', 'exam')),
    target_id UUID NOT NULL,
    prereq_type TEXT NOT NULL CHECK (prereq_type IN ('course', 'exam', 'material')),
    prereq_id UUID NOT NULL,
    created_by TEXT REFERENCES users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (target_type, target_id, prereq_type, prereq_id)
);

CREATE INDEX IF NOT EXISTS idx_prerequisites_target ON prerequisites(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_prerequisites_prereq ON prerequisites(prereq_type, prereq_id);

COMMENT ON TABLE prerequisites IS 'Defines prerequisite relationships: target requires prereq to be completed first';
COMMENT ON TABLE course_completions IS 'Tracks when users complete courses (manual or automatic)';
