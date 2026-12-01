-- One new-issue composer and one comment composer per issue and author.
-- Keep the revision when content clears so stale offline writes cannot revive it.
CREATE TABLE account_drafts (
  workspace_id TEXT NOT NULL REFERENCES workspace_settings(id) ON DELETE CASCADE,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  slot TEXT NOT NULL,
  issue_id TEXT REFERENCES issues(id) ON DELETE CASCADE,
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  revision TEXT NOT NULL,
  payload_json TEXT CHECK (payload_json IS NULL OR json_valid(payload_json)),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, operator_id, slot),
  CHECK ((slot = 'new-issue' AND issue_id IS NULL) OR slot = issue_id)
);
CREATE INDEX account_drafts_issue ON account_drafts(issue_id);
CREATE INDEX account_drafts_team ON account_drafts(team_id);
CREATE INDEX account_drafts_operator ON account_drafts(operator_id);

CREATE TRIGGER account_drafts_operator_erasure AFTER UPDATE OF removed_at, suspended_at ON operators
WHEN NEW.removed_at IS NOT NULL AND NEW.suspended_at IS NULL
BEGIN
  DELETE FROM account_drafts WHERE operator_id = NEW.id;
END;
