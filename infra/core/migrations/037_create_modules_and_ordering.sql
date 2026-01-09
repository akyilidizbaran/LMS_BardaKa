-- 037_create_modules_and_ordering.sql
-- Course Modules system with drag-and-drop ordering support

-- 1. Create course_modules table
CREATE TABLE IF NOT EXISTS course_modules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    position INT NOT NULL DEFAULT 0,
    is_published BOOLEAN DEFAULT true,
    created_by TEXT REFERENCES users(id),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_modules_course_position ON course_modules(course_id, position);
CREATE INDEX IF NOT EXISTS idx_modules_course_id ON course_modules(course_id);

-- 2. Add position and module_id to materials (for ordering within modules)
ALTER TABLE materials ADD COLUMN IF NOT EXISTS position INT NOT NULL DEFAULT 0;
ALTER TABLE materials ADD COLUMN IF NOT EXISTS module_id UUID REFERENCES course_modules(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_materials_position ON materials(course_id, position);
CREATE INDEX IF NOT EXISTS idx_materials_module ON materials(module_id, position);

-- 3. Backfill positions for existing materials based on created_at
WITH ranked AS (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY course_id ORDER BY created_at, id) - 1 as new_pos
    FROM materials
    WHERE position = 0
)
UPDATE materials m
SET position = r.new_pos
FROM ranked r
WHERE m.id = r.id;

COMMENT ON TABLE course_modules IS 'Course modules for organizing content with drag-and-drop ordering';
COMMENT ON COLUMN course_modules.position IS 'Order position for drag-and-drop reordering (0-indexed)';
COMMENT ON COLUMN materials.position IS 'Order position within course or module';
COMMENT ON COLUMN materials.module_id IS 'Optional parent module for grouped materials';
