ALTER TABLE exams
ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_exams_published_at ON exams(published_at);
