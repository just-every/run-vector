CREATE TABLE team_request_forms (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  help_text TEXT NOT NULL,
  description_template TEXT NOT NULL,
  fields_json TEXT NOT NULL CHECK(json_valid(fields_json)),
  published INTEGER NOT NULL CHECK(published IN (0,1)),
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX team_request_forms_team_idx ON team_request_forms(team_id,name,id);

ALTER TABLE evidence_revisions ADD COLUMN request_form_json TEXT CHECK(json_valid(request_form_json));
