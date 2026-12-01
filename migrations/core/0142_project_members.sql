CREATE TABLE project_members (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  start_revision INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(project_id, operator_id)
);
CREATE INDEX project_members_operator ON project_members(operator_id, project_id);

CREATE TRIGGER project_member_erasure AFTER UPDATE OF removed_at, suspended_at ON operators
WHEN NEW.removed_at IS NOT NULL AND NEW.suspended_at IS NULL
BEGIN
  DELETE FROM project_members WHERE operator_id=NEW.id;
END;
