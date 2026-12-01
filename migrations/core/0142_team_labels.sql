-- Preserve the workspace name constraint and every existing label/link row so
-- archives made before this migration can restore into the new schema.
-- A team label uses its ID as a binary key in the original TEXT namespace.
-- Its public name lives in team_label_name and is unique within its own team.
ALTER TABLE labels ADD COLUMN team_id TEXT REFERENCES teams(id) ON DELETE CASCADE;
ALTER TABLE labels ADD COLUMN team_label_name TEXT CHECK (
  (team_id IS NULL AND team_label_name IS NULL) OR
  (team_id IS NOT NULL AND team_label_name IS NOT NULL AND projects_enabled=0 AND name=CAST(id AS BLOB))
);
CREATE UNIQUE INDEX labels_team_name_idx ON labels(team_id,team_label_name) WHERE team_id IS NOT NULL;

DROP VIEW search_issue_documents;
CREATE VIEW search_issue_documents AS
SELECT i.id AS id, i.id AS issue_id,
 i.identifier || ' ' || i.title || ' ' || i.description || ' ' ||
 coalesce(i.expected_outcome,'') || ' ' || coalesce(i.customer_impact,'') || ' ' ||
 coalesce((SELECT group_concat(c.body,' ') FROM issue_comments c
   WHERE c.issue_id=i.id AND c.deleted_at IS NULL),'') || ' ' ||
 coalesce((SELECT group_concat(e.summary,' ') FROM evidence_revisions e WHERE e.issue_id=i.id),'') || ' ' ||
 coalesce((SELECT p.name FROM projects p WHERE p.id=i.project_id AND p.workspace_id=t.workspace_id),'') || ' ' ||
 coalesce((SELECT group_concat(coalesce(l.team_label_name,l.name),' ') FROM issue_labels il JOIN labels l ON l.id=il.label_id
   WHERE il.issue_id=i.id AND l.workspace_id=t.workspace_id AND (l.team_id IS NULL OR l.team_id=i.team_id)),'') AS text
FROM issues i JOIN teams t ON t.id=i.team_id;

DROP TRIGGER search_label_update;
CREATE TRIGGER search_label_update AFTER UPDATE OF name,team_label_name,workspace_id ON labels BEGIN
 DELETE FROM search_issues WHERE id IN (SELECT id FROM issues WHERE id IN (SELECT issue_id FROM issue_labels WHERE label_id=NEW.id));
 INSERT INTO search_issues(id,text) SELECT id,text FROM search_issue_documents WHERE issue_id IN (SELECT id FROM issues WHERE id IN (SELECT issue_id FROM issue_labels WHERE label_id=NEW.id));
 UPDATE search_index_state SET last_successful_index_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=1;
END;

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
