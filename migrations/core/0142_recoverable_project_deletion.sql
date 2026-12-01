ALTER TABLE workspace_settings ADD COLUMN project_retention_days INTEGER NOT NULL DEFAULT 30
  CHECK(project_retention_days BETWEEN 7 AND 90);

CREATE TABLE project_deletions (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  deletion_id TEXT NOT NULL UNIQUE,
  actor_id TEXT NOT NULL REFERENCES operators(id),
  session_hash TEXT,
  deleted_at TEXT NOT NULL,
  purge_at TEXT NOT NULL
);
CREATE INDEX project_deletions_due ON project_deletions(purge_at,project_id);

CREATE TABLE project_deleted_memberships (
  issue_id TEXT PRIMARY KEY REFERENCES issues(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  milestone_id TEXT REFERENCES project_milestones(id) ON DELETE SET NULL
);
CREATE INDEX project_deleted_memberships_project ON project_deleted_memberships(project_id);

-- Membership captured at deletion is eligible only until it is replaced.
CREATE TRIGGER project_deleted_membership_reassigned AFTER UPDATE OF project_id ON issues
WHEN NEW.project_id IS NOT NULL AND NEW.project_id IS NOT OLD.project_id BEGIN
  DELETE FROM project_deleted_memberships WHERE issue_id=NEW.id;
END;

-- Commit-time protection also applies to writers that do not have a private
-- visibility projection, such as scheduled jobs and staged imports.
CREATE TRIGGER project_deleted_issue_insert BEFORE INSERT ON issues
WHEN EXISTS (SELECT 1 FROM project_deletions WHERE project_id=NEW.project_id) BEGIN
  SELECT RAISE(ABORT,'project_deleted');
END;
CREATE TRIGGER project_deleted_issue_update BEFORE UPDATE OF project_id ON issues
WHEN NEW.project_id IS NOT OLD.project_id
AND EXISTS (SELECT 1 FROM project_deletions WHERE project_id=NEW.project_id) BEGIN
  SELECT RAISE(ABORT,'project_deleted');
END;
