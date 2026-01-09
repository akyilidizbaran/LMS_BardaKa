CREATE TABLE IF NOT EXISTS enrollments (
    user_id TEXT NOT NULL REFERENCES users(id),
    course_id UUID NOT NULL REFERENCES courses(id),
    role_in_course TEXT NOT NULL CHECK (role_in_course IN ('student', 'instructor')),
    created_at TIMESTAMPTZ DEFAULT now(),
    UNIQUE(user_id, course_id)
);
