-- Allow SCORM/H5P kinds for materials
ALTER TABLE materials
    DROP CONSTRAINT IF EXISTS materials_kind_check;

ALTER TABLE materials
    ADD CONSTRAINT materials_kind_check CHECK (kind IN ('link', 'file', 'scorm', 'h5p'));

COMMENT ON COLUMN materials.kind IS 'Material type: link, file, scorm, h5p';
