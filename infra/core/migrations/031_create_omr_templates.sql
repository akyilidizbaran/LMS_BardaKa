-- OMR Templates Table
-- Stores template definitions for different OMR sheet layouts

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS omr_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    config JSONB NOT NULL,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- Default template for standard 50-question A-E bubble sheets
INSERT INTO omr_templates (key, name, config) VALUES (
    'default_v1',
    'Standard 50 Questions (A-E)',
    '{
        "page": { "width": 2480, "height": 3508, "dpi": 300 },
        "markers": { "type": "corner_squares", "minArea": 3000 },
        "questions": { "count": 50, "choices": ["A", "B", "C", "D", "E"] },
        "grid": { 
            "topLeft": [200, 400], 
            "bubbleRadius": 15, 
            "xStep": 60, 
            "yStep": 40,
            "autoDetect": true
        },
        "thresholds": {
            "fillRatio": 0.35,
            "confidenceMin": 0.6,
            "multiMarkMargin": 0.15
        }
    }'::jsonb
) ON CONFLICT (key) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_omr_templates_key ON omr_templates(key);
