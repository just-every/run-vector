-- An Asana move-in publishes all of its native rows and this replay receipt in
-- one transaction. Receipt data contains source GIDs and counts, never files.
CREATE TABLE vector_asana_imports (
 workspace_id TEXT NOT NULL REFERENCES workspace_settings(id),
 source_workspace TEXT NOT NULL,
 id TEXT NOT NULL UNIQUE,
 file_digest TEXT NOT NULL,
 receipt_json TEXT NOT NULL,
 created_at TEXT NOT NULL,
 PRIMARY KEY (workspace_id, source_workspace)
);
