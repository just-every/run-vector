-- Keep the original lifecycle constraint and its terminal-state triggers.
ALTER TABLE projects ADD COLUMN paused INTEGER NOT NULL DEFAULT 0 CHECK(paused IN (0,1));

CREATE TABLE project_updates (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
  request_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('on-track','at-risk','off-track')),
  body TEXT NOT NULL,
  target_date TEXT,
  audience TEXT NOT NULL CHECK(json_valid(audience) AND json_type(audience)='array'),
  created_at TEXT NOT NULL,
  UNIQUE(project_id,request_id)
);
CREATE INDEX project_updates_timeline ON project_updates(project_id,created_at DESC,id DESC);
