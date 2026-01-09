-- 028_create_material_progress.sql
-- Progress tracking for course materials

CREATE TABLE IF NOT EXISTS material_progress (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    material_id UUID NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
    progress_pct INT DEFAULT 0 CHECK (progress_pct >= 0 AND progress_pct <= 100),
    last_position_json JSONB, -- { "type":"pdf", "page": 7 } or { "type":"video", "seconds": 123 }
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    UNIQUE (user_id, material_id)
);

CREATE INDEX IF NOT EXISTS idx_progress_user ON material_progress(user_id);
CREATE INDEX IF NOT EXISTS idx_progress_material ON material_progress(material_id);

COMMENT ON TABLE material_progress IS 'Tracks user progress on course materials (PDF page, video timestamp)';
