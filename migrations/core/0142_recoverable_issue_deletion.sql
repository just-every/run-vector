CREATE TABLE recently_deleted_issues (
  issue_id TEXT PRIMARY KEY REFERENCES issues(id) ON DELETE CASCADE,
  deleted_by TEXT NOT NULL REFERENCES operators(id),
  deleted_at TEXT NOT NULL,
  purge_at TEXT NOT NULL,
  action_id TEXT NOT NULL UNIQUE,
  version INTEGER NOT NULL
);
CREATE INDEX recently_deleted_issues_expiry ON recently_deleted_issues(purge_at, issue_id);

CREATE TABLE issue_deletion_settings (
  workspace_id TEXT PRIMARY KEY REFERENCES workspace_settings(id) ON DELETE CASCADE,
  retention_days INTEGER NOT NULL DEFAULT 30 CHECK(retention_days BETWEEN 7 AND 90),
  members_delete_team_issues INTEGER NOT NULL DEFAULT 0 CHECK(members_delete_team_issues IN (0,1))
);
