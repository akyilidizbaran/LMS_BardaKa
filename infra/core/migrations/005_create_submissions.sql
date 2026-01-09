CREATE TABLE IF NOT EXISTS submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment_id UUID NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    student_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    file_key TEXT,
    url TEXT,
    submitted_at TIMESTAMPTZ DEFAULT NOW(),
    grade NUMERIC,
    feedback TEXT,
    graded_at TIMESTAMPTZ,
    graded_by TEXT REFERENCES users(id),
    UNIQUE(assignment_id, student_user_id)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_submissions_assignment_id ON submissions(assignment_id);
CREATE INDEX IF NOT EXISTS idx_submissions_student_id ON submissions(student_user_id);
