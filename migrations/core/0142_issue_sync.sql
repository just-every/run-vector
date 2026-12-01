-- Advance the affected teams' revisions in the issue transaction. A move
-- changes both lists, including for members who can only see the source.
CREATE TABLE issue_sync_revisions (
 team_id TEXT PRIMARY KEY REFERENCES teams(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL
);

CREATE TRIGGER issue_sync_insert AFTER INSERT ON issues BEGIN
 INSERT INTO issue_sync_revisions VALUES (NEW.team_id,1)
 ON CONFLICT(team_id) DO UPDATE SET revision=revision+1;
END;

CREATE TRIGGER issue_sync_update AFTER UPDATE ON issues BEGIN
 INSERT INTO issue_sync_revisions VALUES (NEW.team_id,1)
 ON CONFLICT(team_id) DO UPDATE SET revision=revision+1;
 INSERT INTO issue_sync_revisions SELECT OLD.team_id,1 WHERE OLD.team_id<>NEW.team_id
 ON CONFLICT(team_id) DO UPDATE SET revision=revision+1;
END;

CREATE TRIGGER issue_sync_delete AFTER DELETE ON issues BEGIN
 INSERT INTO issue_sync_revisions VALUES (OLD.team_id,1)
 ON CONFLICT(team_id) DO UPDATE SET revision=revision+1;
END;
