-- 010_create_exam_tables.sql

CREATE TABLE IF NOT EXISTS exams (
    id UUID PRIMARY KEY,
    title VARCHAR(255) NOT NULL,
    description TEXT,
    duration_seconds INTEGER NOT NULL DEFAULT 3600, -- 1 hour default
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS questions (
    id UUID PRIMARY KEY,
    exam_id UUID REFERENCES exams(id) ON DELETE CASCADE,
    prompt TEXT NOT NULL,
    choices_json JSONB NOT NULL, -- e.g. [{"key": "a", "text": "Option A"}, ...]
    correct_choice_key VARCHAR(50) NOT NULL,
    points INTEGER DEFAULT 1,
    order_index INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS exam_sessions (
    id UUID PRIMARY KEY,
    exam_id UUID REFERENCES exams(id),
    user_id TEXT REFERENCES users(id),
    status VARCHAR(50) DEFAULT 'started', -- started, submitted
    started_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    ends_at TIMESTAMP WITH TIME ZONE,
    submitted_at TIMESTAMP WITH TIME ZONE,
    score_total INTEGER DEFAULT 0,
    CONSTRAINT uniq_active_session UNIQUE (exam_id, user_id) 
    -- Assuming one attempt for demo, or logic will handle "if exists return session"
);

CREATE TABLE IF NOT EXISTS exam_answers (
    id UUID PRIMARY KEY,
    session_id UUID REFERENCES exam_sessions(id) ON DELETE CASCADE,
    question_id UUID REFERENCES questions(id),
    selected_choice_key VARCHAR(50),
    is_correct BOOLEAN DEFAULT false,
    points_awarded INTEGER DEFAULT 0,
    answered_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    UNIQUE(session_id, question_id)
);

CREATE TABLE IF NOT EXISTS proctoring_uploads (
    id UUID PRIMARY KEY,
    session_id UUID REFERENCES exam_sessions(id) ON DELETE CASCADE,
    type VARCHAR(50), -- webcam, screen
    object_key TEXT NOT NULL,
    size INTEGER,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_questions_exam_id ON questions(exam_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON exam_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_answers_session ON exam_answers(session_id);
