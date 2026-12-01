CREATE TABLE recurring_issue_series (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace_settings(id),
  team_id TEXT NOT NULL REFERENCES teams(id),
  operator_id TEXT NOT NULL REFERENCES operators(id),
  configuration_json TEXT NOT NULL CHECK(json_valid(configuration_json)),
  state TEXT NOT NULL CHECK(state IN ('active','paused','ended')),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version > 0),
  anchor_day TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  last_slot TEXT,
  last_issue_id TEXT,
  last_outcome TEXT CHECK(last_outcome IN ('created','skipped_open','blocked')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX recurring_issue_team ON recurring_issue_series(workspace_id,team_id);
CREATE INDEX recurring_issue_active ON recurring_issue_series(team_id) WHERE state='active';

-- Restore keeps the configuration and slot receipt but requires an explicit resume.
CREATE TABLE recurring_issue_restore_holds (
  series_id TEXT PRIMARY KEY REFERENCES recurring_issue_series(id)
);
CREATE TRIGGER recurring_issue_restore_complete AFTER INSERT ON vector_restore_status BEGIN
  INSERT OR IGNORE INTO recurring_issue_restore_holds(series_id)
  SELECT id FROM recurring_issue_series WHERE state='active';
END;
CREATE TRIGGER recurring_issue_restore_updated AFTER UPDATE OF effects_held ON vector_restore_status WHEN NEW.effects_held=1 BEGIN
  INSERT OR IGNORE INTO recurring_issue_restore_holds(series_id)
  SELECT id FROM recurring_issue_series WHERE state='active';
END;
