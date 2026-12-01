-- Retain the deletion's team scope even if an issue is moved or erased.
-- A NULL scope predates this migration and is recoverable by an Owner.
ALTER TABLE project_deletions ADD COLUMN team_ids_json TEXT
  CHECK(team_ids_json IS NULL OR (json_valid(team_ids_json) AND json_type(team_ids_json)='array'));
