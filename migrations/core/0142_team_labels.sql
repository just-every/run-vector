-- Replace workspace-wide name uniqueness with one namespace per scope.
-- Preserve link rows and their timestamps without replaying search or SLA effects.
CREATE TABLE label_migration_backup AS SELECT * FROM labels;
CREATE TABLE issue_label_migration_backup AS SELECT issue_id,label_id,created_at FROM issue_labels;
CREATE TABLE project_label_migration_backup AS SELECT project_id,label_id,created_at FROM project_labels;

DROP TRIGGER search_issue_labels_insert;
DROP TRIGGER search_issue_labels_update;
DROP TRIGGER search_issue_labels_delete;
DROP TRIGGER browse_issue_labels_insert;
DROP TRIGGER browse_issue_labels_update;
DROP TRIGGER browse_issue_labels_delete;
DROP TRIGGER sla_label_match;

DELETE FROM issue_labels;
DELETE FROM project_labels;
DROP TABLE labels;
CREATE TABLE labels (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace_settings(id),
  name TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  projects_enabled INTEGER NOT NULL DEFAULT 0 CHECK (projects_enabled IN (0,1)),
  team_id TEXT REFERENCES teams(id) ON DELETE CASCADE,
  CHECK (team_id IS NULL OR projects_enabled=0)
);

CREATE UNIQUE INDEX labels_workspace_name_idx ON labels(workspace_id,name) WHERE team_id IS NULL;
CREATE UNIQUE INDEX labels_team_name_idx ON labels(team_id,name) WHERE team_id IS NOT NULL;

INSERT INTO labels(id,workspace_id,name,color,created_at,updated_at,projects_enabled)
  SELECT id,workspace_id,name,color,created_at,updated_at,projects_enabled FROM label_migration_backup;
INSERT INTO issue_labels(issue_id,label_id,created_at) SELECT issue_id,label_id,created_at FROM issue_label_migration_backup;
INSERT INTO project_labels(project_id,label_id,created_at) SELECT project_id,label_id,created_at FROM project_label_migration_backup;
DROP TABLE label_migration_backup;
DROP TABLE issue_label_migration_backup;
DROP TABLE project_label_migration_backup;

CREATE TRIGGER search_issue_labels_insert AFTER INSERT ON issue_labels BEGIN
 DELETE FROM search_issues WHERE id IN (SELECT id FROM issues WHERE id=NEW.issue_id);
 INSERT INTO search_issues(id,text) SELECT id,text FROM search_issue_documents WHERE issue_id IN (SELECT id FROM issues WHERE id=NEW.issue_id);
 UPDATE search_index_state SET last_successful_index_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=1;
END;

CREATE TRIGGER search_issue_labels_update AFTER UPDATE OF issue_id,label_id ON issue_labels BEGIN
 DELETE FROM search_issues WHERE id IN (SELECT id FROM issues WHERE id IN (OLD.issue_id,NEW.issue_id));
 INSERT INTO search_issues(id,text) SELECT id,text FROM search_issue_documents WHERE issue_id IN (SELECT id FROM issues WHERE id IN (OLD.issue_id,NEW.issue_id));
 UPDATE search_index_state SET last_successful_index_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=1;
END;

CREATE TRIGGER search_issue_labels_delete AFTER DELETE ON issue_labels BEGIN
 DELETE FROM search_issues WHERE id IN (SELECT id FROM issues WHERE id=OLD.issue_id);
 INSERT INTO search_issues(id,text) SELECT id,text FROM search_issue_documents WHERE issue_id IN (SELECT id FROM issues WHERE id=OLD.issue_id);
 UPDATE search_index_state SET last_successful_index_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=1;
END;

CREATE TRIGGER search_label_update AFTER UPDATE OF name,workspace_id ON labels BEGIN
 DELETE FROM search_issues WHERE id IN (SELECT id FROM issues WHERE id IN (SELECT issue_id FROM issue_labels WHERE label_id=NEW.id));
 INSERT INTO search_issues(id,text) SELECT id,text FROM search_issue_documents WHERE issue_id IN (SELECT id FROM issues WHERE id IN (SELECT issue_id FROM issue_labels WHERE label_id=NEW.id));
 UPDATE search_index_state SET last_successful_index_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=1;
END;

CREATE TRIGGER browse_labels_insert AFTER INSERT ON labels BEGIN
 UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER browse_labels_update AFTER UPDATE ON labels BEGIN
 UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER browse_labels_delete AFTER DELETE ON labels BEGIN
 UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER browse_issue_labels_insert AFTER INSERT ON issue_labels BEGIN
 UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER browse_issue_labels_update AFTER UPDATE ON issue_labels BEGIN
 UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER browse_issue_labels_delete AFTER DELETE ON issue_labels BEGIN
 UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER sla_label_match AFTER INSERT ON issue_labels BEGIN
 INSERT OR IGNORE INTO issue_sla_clocks(issue_id,team_id,rule_json,timezone,started_at,observed_at,elapsed_minutes,revision)
 SELECT i.id,i.team_id,r.body_json,w.timezone,max(NEW.created_at,r.created_at),max(NEW.created_at,r.created_at),0,lower(hex(randomblob(16)))
 FROM issues i JOIN teams t ON t.id=i.team_id JOIN team_slas r ON r.team_id=i.team_id JOIN workspace_settings w ON w.id=t.workspace_id
 JOIN workflow_statuses st ON st.id=i.status_id
 WHERE i.id=NEW.issue_id AND NOT EXISTS(SELECT 1 FROM vector_import_revisions imported WHERE imported.issue_id=i.id) AND json_extract(r.body_json,'$.enabled')=1 AND (json_extract(r.body_json,'$.priority') IS NULL OR json_extract(r.body_json,'$.priority')=i.priority)
 AND (json_extract(r.body_json,'$.labelId') IS NULL OR EXISTS(SELECT 1 FROM issue_labels l WHERE l.issue_id=i.id AND l.label_id=json_extract(r.body_json,'$.labelId')))
 AND t.archived_at IS NULL AND i.archived_at IS NULL AND st.category NOT IN ('completed','canceled','duplicate')
 AND NOT EXISTS(SELECT 1 FROM vector_restore_status WHERE effects_held=1)
 AND NOT EXISTS(SELECT 1 FROM rer_portability_state WHERE applying=1);
END;

CREATE TRIGGER project_label_usage BEFORE UPDATE OF projects_enabled ON labels
WHEN NEW.projects_enabled=0 AND EXISTS(SELECT 1 FROM project_labels WHERE label_id=OLD.id)
BEGIN SELECT RAISE(ABORT,'project_label_in_use'); END;


CREATE TRIGGER team_label_owner BEFORE INSERT ON labels
WHEN NEW.team_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM teams WHERE id=NEW.team_id AND workspace_id=NEW.workspace_id
)
BEGIN SELECT RAISE(ABORT,'invalid_label_scope'); END;
CREATE TRIGGER team_label_scope_immutable BEFORE UPDATE OF team_id,workspace_id ON labels
WHEN (OLD.team_id IS NOT NULL OR NEW.team_id IS NOT NULL)
  AND (NEW.team_id IS NOT OLD.team_id OR NEW.workspace_id<>OLD.workspace_id)
BEGIN SELECT RAISE(ABORT,'invalid_label_scope'); END;

CREATE TRIGGER issue_team_label_admission BEFORE INSERT ON issue_labels
WHEN EXISTS(SELECT 1 FROM labels l JOIN issues i ON i.id=NEW.issue_id
  WHERE l.id=NEW.label_id AND l.team_id IS NOT NULL AND l.team_id<>i.team_id)
BEGIN SELECT RAISE(ABORT,'invalid_label_scope'); END;
CREATE TRIGGER issue_team_label_update_admission BEFORE UPDATE OF issue_id,label_id ON issue_labels
WHEN EXISTS(SELECT 1 FROM labels l JOIN issues i ON i.id=NEW.issue_id
  WHERE l.id=NEW.label_id AND l.team_id IS NOT NULL AND l.team_id<>i.team_id)
BEGIN SELECT RAISE(ABORT,'invalid_label_scope'); END;

-- Team changes keep workspace labels and release the source team's labels.
CREATE TRIGGER issue_move_team_labels AFTER UPDATE OF team_id ON issues
WHEN NEW.team_id<>OLD.team_id
BEGIN
  DELETE FROM issue_labels WHERE issue_id=NEW.id AND label_id IN (
    SELECT id FROM labels WHERE team_id IS NOT NULL AND team_id<>NEW.team_id
  );
END;
