-- 029_create_material_notes.sql
-- Personal notes on course materials

CREATE TABLE IF NOT EXISTS material_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    material_id UUID NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
    content TEXT NOT NULL,
    page_ref_json JSONB, -- { "type":"pdf", "page": 7 } optional page reference
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notes_user_material ON material_notes(user_id, material_id);

COMMENT ON TABLE material_notes IS 'User personal notes on course materials with optional page/time references';
