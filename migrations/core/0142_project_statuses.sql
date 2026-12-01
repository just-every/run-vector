CREATE TABLE project_statuses (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace_settings(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK(category IN ('backlog','planned','started','paused','completed','canceled')),
  name TEXT NOT NULL COLLATE NOCASE,
  color TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL CHECK(position >= 0),
  UNIQUE(workspace_id, name)
);

CREATE INDEX project_statuses_workspace_order ON project_statuses(workspace_id, category, position, id);

-- Existing workspaces retain the label Active. Fresh workspaces use In Progress.
CREATE VIEW project_status_defaults AS
  SELECT column1 AS category,column2 AS name,column3 AS color FROM (VALUES
    ('backlog','Backlog','#64748b'),
    ('planned','Planned','#6366f1'),
    ('started','In Progress','#2563eb'),
    ('paused','Paused','#a16207'),
    ('completed','Completed','#15803d'),
    ('canceled','Canceled','#b91c1c')
  );

INSERT INTO project_statuses(id,workspace_id,category,name,color,position)
SELECT upper(hex(randomblob(13))),w.id,d.category,
  CASE WHEN d.category='started' THEN 'Active' ELSE d.name END,d.color,0
FROM workspace_settings w CROSS JOIN project_status_defaults d;

CREATE TRIGGER project_statuses_workspace_defaults AFTER INSERT ON workspace_settings
WHEN NOT EXISTS(SELECT 1 FROM rer_portability_state WHERE applying=1)
BEGIN
  INSERT INTO project_statuses(id,workspace_id,category,name,color,position)
  SELECT upper(hex(randomblob(13))),NEW.id,category,name,color,0 FROM project_status_defaults;
END;

-- Keep the original lifecycle column for existing writers, terminal report
-- triggers and retained archive data. New categories use 'planned' there.
ALTER TABLE projects ADD COLUMN status_id TEXT REFERENCES project_statuses(id) DEFERRABLE INITIALLY DEFERRED;

-- The backfill changes neither issue-list membership nor indexed project text.
DROP TRIGGER browse_projects_update;
DROP TRIGGER search_projects_update;

UPDATE projects AS p SET status_id=(
  SELECT s.id FROM project_statuses s WHERE s.workspace_id=p.workspace_id
  AND s.category=CASE p.lifecycle WHEN 'active' THEN 'started' ELSE p.lifecycle END
);

CREATE INDEX projects_status ON projects(status_id);

CREATE TRIGGER browse_projects_update AFTER UPDATE ON projects BEGIN
 UPDATE issue_list_revision SET revision=revision+1 WHERE id=1;
END;

CREATE TRIGGER search_projects_update AFTER UPDATE ON projects BEGIN
 DELETE FROM search_projects WHERE id=OLD.id;
 INSERT INTO search_projects(id,name) VALUES(NEW.id,NEW.name);
 DELETE FROM search_issues WHERE id IN (SELECT id FROM issues WHERE project_id=NEW.id);
 INSERT INTO search_issues(id,text) SELECT id,text FROM search_issue_documents WHERE issue_id IN (SELECT id FROM issues WHERE project_id=NEW.id);
 UPDATE search_index_state SET last_successful_index_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=1;
END;
