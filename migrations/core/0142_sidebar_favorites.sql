CREATE TABLE favorite_folders (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  name TEXT COLLATE NOCASE NOT NULL,
  UNIQUE(operator_id, name)
);

CREATE TABLE sidebar_favorites (
  id TEXT PRIMARY KEY,
  operator_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES favorite_folders(id) ON DELETE SET NULL,
  issue_id TEXT REFERENCES issues(id) ON DELETE CASCADE,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  view_id TEXT REFERENCES saved_views(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  CHECK ((issue_id IS NOT NULL) + (project_id IS NOT NULL) + (view_id IS NOT NULL) = 1),
  UNIQUE(operator_id, issue_id),
  UNIQUE(operator_id, project_id),
  UNIQUE(operator_id, view_id)
);

CREATE INDEX sidebar_favorites_order ON sidebar_favorites(operator_id, folder_id, position);
CREATE INDEX sidebar_favorites_folder ON sidebar_favorites(folder_id);
CREATE INDEX sidebar_favorites_issue ON sidebar_favorites(issue_id);
CREATE INDEX sidebar_favorites_project ON sidebar_favorites(project_id);
CREATE INDEX sidebar_favorites_view ON sidebar_favorites(view_id);
