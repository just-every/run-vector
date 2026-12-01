-- Replace the required foreign key in place so run history, usage, and restore
-- holds keep their parent throughout the upgrade.
ALTER TABLE automation_rules ADD COLUMN slack_destination TEXT REFERENCES vector_webhook_destinations(id);
UPDATE automation_rules SET slack_destination = destination_id;
ALTER TABLE automation_rules DROP COLUMN destination_id;
ALTER TABLE automation_rules RENAME COLUMN slack_destination TO destination_id;
