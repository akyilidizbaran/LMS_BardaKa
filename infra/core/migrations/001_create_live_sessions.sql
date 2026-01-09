CREATE TABLE IF NOT EXISTS live_sessions (
    id TEXT PRIMARY KEY,
    course_id TEXT NOT NULL,
    title TEXT,
    room_name TEXT NOT NULL UNIQUE,
    join_url TEXT NOT NULL,
    starts_at TIMESTAMPTZ,
    duration_min INT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
