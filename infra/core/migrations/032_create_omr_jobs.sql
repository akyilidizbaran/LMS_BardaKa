-- OMR Jobs Table
-- Stores processing jobs for uploaded bubble sheets

CREATE TABLE IF NOT EXISTS omr_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    template_id UUID REFERENCES omr_templates(id) ON DELETE SET NULL,
    source TEXT NOT NULL CHECK (source IN ('web', 'mobile')),
    input_type TEXT NOT NULL CHECK (input_type IN ('image', 'pdf')),
    object_key TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'uploaded' CHECK (status IN ('uploaded', 'processing', 'ready', 'confirmed', 'failed')),
    result_json JSONB,
    confirmed_json JSONB,
    preview_object_key TEXT,
    error TEXT,
    processing_started_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT now(),
    updated_at TIMESTAMPTZ DEFAULT now()
);

-- Indexes for efficient querying
CREATE INDEX IF NOT EXISTS idx_omr_jobs_user_created ON omr_jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_omr_jobs_status ON omr_jobs(status);
CREATE INDEX IF NOT EXISTS idx_omr_jobs_object_key ON omr_jobs(object_key);
