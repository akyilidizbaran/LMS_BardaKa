CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS email_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type TEXT NOT NULL,
    to_email TEXT NOT NULL,
    user_id TEXT,
    related_entity_type TEXT,
    related_entity_id TEXT,
    status TEXT NOT NULL,
    provider_message_id TEXT,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_logs_created_at ON email_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_logs_event_related ON email_logs(event_type, related_entity_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_email_logs_exam_started
    ON email_logs(event_type, related_entity_id)
    WHERE event_type = 'EXAM_STARTED' AND related_entity_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_email_logs_assignment_assigned
    ON email_logs(event_type, related_entity_id, user_id)
    WHERE event_type = 'ASSIGNMENT_ASSIGNED' AND related_entity_id IS NOT NULL AND user_id IS NOT NULL;
