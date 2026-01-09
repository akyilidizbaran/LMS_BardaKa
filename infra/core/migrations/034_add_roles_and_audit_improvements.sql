-- Migration: Add assistant and guest roles support + audit_logs table improvements
-- This migration does not change existing data, only ensures audit_logs table exists
-- and adds constraints for better data integrity.

-- Ensure audit_logs table exists with proper structure
CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    actor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    actor_role TEXT,
    action_type TEXT NOT NULL,
    entity_type TEXT,
    entity_id TEXT,
    ip TEXT,
    user_agent TEXT,
    status TEXT DEFAULT 'SUCCESS',
    meta JSONB
);

-- Create indexes for common queries
CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_user_id ON audit_logs(actor_user_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_type ON audit_logs(action_type);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity_type ON audit_logs(entity_type);

-- Add comment for documentation
COMMENT ON TABLE audit_logs IS 'Audit trail for security-critical actions. Roles: admin, instructor, student, assistant, guest.';
COMMENT ON COLUMN audit_logs.actor_role IS 'Role at time of action: admin, instructor, student, assistant, guest';

-- Note: Roles 'assistant' and 'guest' are now valid values for users.role TEXT column.
-- No schema change needed as role is TEXT, but application enforces valid values.
