CREATE TABLE blocker_eta_followups (
  id TEXT PRIMARY KEY REFERENCES notifications(id) ON DELETE CASCADE,
  blocked_issue_id TEXT NOT NULL,
  blocking_issue_id TEXT NOT NULL,
  requester_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  promised_date TEXT,
  settled_at TEXT,
  CHECK (settled_at IS NULL OR promised_date IS NOT NULL),
  UNIQUE (blocked_issue_id, blocking_issue_id),
  FOREIGN KEY (blocked_issue_id, blocking_issue_id)
    REFERENCES issue_dependencies(blocked_issue_id, blocking_issue_id) ON DELETE CASCADE
);
CREATE INDEX blocker_eta_blocking_issue ON blocker_eta_followups(blocking_issue_id);
CREATE INDEX blocker_eta_due ON blocker_eta_followups(promised_date)
  WHERE settled_at IS NULL AND promised_date IS NOT NULL;

-- Closing or reassigning either issue ends the current request, even if the
-- issue is subsequently reopened or reassigned before the next scheduler run.
CREATE TRIGGER blocker_eta_issue_changed
AFTER UPDATE OF status_id, archived_at, assignee_operator_id ON issues
WHEN NEW.assignee_operator_id IS NOT OLD.assignee_operator_id
  OR NEW.archived_at IS NOT NULL
  OR EXISTS (SELECT 1 FROM workflow_statuses WHERE id=NEW.status_id
    AND category IN ('completed', 'canceled', 'duplicate'))
BEGIN
  DELETE FROM blocker_eta_followups WHERE blocked_issue_id=NEW.id OR blocking_issue_id=NEW.id;
END;
