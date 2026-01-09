-- 025_add_seb_policy_to_exams.sql
-- Add SEB policy configuration for SEB Config v2

ALTER TABLE exams ADD COLUMN IF NOT EXISTS seb_policy JSONB;

COMMENT ON COLUMN exams.seb_policy IS 'SEB policy config (urls, clipboard/devtools/printscreen, apps, browserExamKey)';
