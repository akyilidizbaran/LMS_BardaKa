-- 019_create_proctoring.sql
-- Lightweight proctoring tables for exam monitoring

-- Proctoring Sessions (one per exam attempt)
CREATE TABLE IF NOT EXISTS proctoring_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    attempt_id UUID UNIQUE REFERENCES exam_attempts(id) ON DELETE CASCADE,
    exam_id UUID REFERENCES exams(id) ON DELETE CASCADE,
    course_id UUID REFERENCES courses(id) ON DELETE CASCADE,
    student_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
    started_at TIMESTAMPTZ DEFAULT NOW(),
    closed_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Proctoring Events (heartbeats, snapshots, focus changes, flags)
CREATE TABLE IF NOT EXISTS proctoring_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id UUID REFERENCES proctoring_sessions(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('heartbeat', 'snapshot', 'focus_change', 'network_change', 'manual_flag')),
    payload JSONB NULL,
    object_key TEXT NULL,  -- MinIO file key for snapshots
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for efficient querying
CREATE INDEX IF NOT EXISTS idx_proctoring_sessions_attempt ON proctoring_sessions(attempt_id);
CREATE INDEX IF NOT EXISTS idx_proctoring_sessions_student ON proctoring_sessions(student_id);
CREATE INDEX IF NOT EXISTS idx_proctoring_sessions_exam ON proctoring_sessions(exam_id);
CREATE INDEX IF NOT EXISTS idx_proctoring_events_session ON proctoring_events(session_id);
CREATE INDEX IF NOT EXISTS idx_proctoring_events_type ON proctoring_events(type);
CREATE INDEX IF NOT EXISTS idx_proctoring_events_created ON proctoring_events(created_at);
