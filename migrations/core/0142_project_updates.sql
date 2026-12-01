CREATE TABLE project_updates (
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 author_id TEXT REFERENCES operators(id) ON DELETE SET NULL,
 request_id TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('on-track','at-risk','off-track')),
 body TEXT NOT NULL,
 audience TEXT NOT NULL CHECK(json_valid(audience) AND json_type(audience)='array'),
 created_at TEXT NOT NULL,
 UNIQUE(project_id,request_id)
);
CREATE INDEX project_updates_timeline ON project_updates(project_id,created_at DESC,id DESC);

CREATE TABLE project_update_notifications (
 id TEXT PRIMARY KEY,
 update_id TEXT NOT NULL REFERENCES project_updates(id) ON DELETE CASCADE,
 recipient_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
 read_at TEXT,
 UNIQUE(update_id,recipient_id)
);
CREATE INDEX project_update_notifications_recipient ON project_update_notifications(recipient_id);
