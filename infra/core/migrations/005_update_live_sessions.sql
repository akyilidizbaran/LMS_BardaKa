ALTER TABLE live_sessions ADD COLUMN IF NOT EXISTS course_uuid UUID REFERENCES courses(id);
ALTER TABLE live_sessions ADD COLUMN IF NOT EXISTS course_code TEXT;
