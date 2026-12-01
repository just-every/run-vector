CREATE TABLE update_schedules (
  workspace_id TEXT NOT NULL REFERENCES workspace_settings(id),
  subject_kind TEXT NOT NULL CHECK(subject_kind IN ('project','initiative')),
  subject_id TEXT NOT NULL,
  cadence TEXT CHECK(cadence IN ('weekly','fortnightly')),
  weekday INTEGER CHECK(weekday BETWEEN 1 AND 5),
  starts_on TEXT,
  revision INTEGER NOT NULL CHECK(revision > 0),
  CHECK((cadence IS NULL AND weekday IS NULL AND starts_on IS NULL) OR
        (cadence IS NOT NULL AND weekday IS NOT NULL AND starts_on IS NOT NULL)),
  PRIMARY KEY(subject_kind,subject_id)
);

CREATE TABLE status_updates (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace_settings(id),
  subject_kind TEXT NOT NULL CHECK(subject_kind IN ('project','initiative')),
  subject_id TEXT NOT NULL,
  author_id TEXT NOT NULL REFERENCES operators(id),
  status TEXT NOT NULL CHECK(status IN ('on-track','at-risk','off-track')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  schedule_revision INTEGER,
  period_on TEXT,
  CHECK((schedule_revision IS NULL) = (period_on IS NULL))
);
CREATE INDEX status_updates_history ON status_updates(subject_kind,subject_id,created_at DESC,id DESC);
CREATE INDEX status_updates_period ON status_updates(subject_kind,subject_id,schedule_revision,period_on);

CREATE TABLE update_reminders (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspace_settings(id),
  subject_kind TEXT NOT NULL CHECK(subject_kind IN ('project','initiative')),
  subject_id TEXT NOT NULL,
  period_on TEXT NOT NULL,
  recipient_id TEXT REFERENCES operators(id),
  created_at TEXT NOT NULL,
  read_at TEXT,
  UNIQUE(subject_kind,subject_id,period_on)
);
CREATE INDEX update_reminders_inbox ON update_reminders(recipient_id,created_at DESC,id DESC);

CREATE TRIGGER project_updates_delete AFTER DELETE ON projects BEGIN
  DELETE FROM update_schedules WHERE subject_kind='project' AND subject_id=OLD.id;
  DELETE FROM status_updates WHERE subject_kind='project' AND subject_id=OLD.id;
  DELETE FROM update_reminders WHERE subject_kind='project' AND subject_id=OLD.id;
END;

CREATE TRIGGER initiative_updates_delete AFTER DELETE ON initiatives BEGIN
  DELETE FROM update_schedules WHERE subject_kind='initiative' AND subject_id=OLD.id;
  DELETE FROM status_updates WHERE subject_kind='initiative' AND subject_id=OLD.id;
  DELETE FROM update_reminders WHERE subject_kind='initiative' AND subject_id=OLD.id;
END;
