CREATE TABLE triage_routing_settings (
  id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES workspace_settings(id),
  team_id TEXT REFERENCES teams(id),
  version INTEGER NOT NULL CHECK (version > 0),
  rules_json TEXT NOT NULL CHECK (json_valid(rules_json) AND json_type(rules_json) = 'array'),
  updated_at TEXT NOT NULL,
  CHECK (id = COALESCE(team_id, workspace_id)),
  PRIMARY KEY (workspace_id, id)
);
