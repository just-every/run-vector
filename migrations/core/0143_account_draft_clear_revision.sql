-- Retain the most recent clear across later saves so an offline edit from a
-- discarded or submitted draft cannot be recovered over a newly started one.
ALTER TABLE account_drafts ADD COLUMN cleared_revision TEXT;
UPDATE account_drafts SET cleared_revision = revision WHERE payload_json IS NULL;
