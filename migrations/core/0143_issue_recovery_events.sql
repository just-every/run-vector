CREATE TRIGGER vector_issue_recovery_audit AFTER INSERT ON issue_activity
WHEN NEW.kind IN ('issue.trashed','issue.restored') BEGIN
  INSERT INTO audit_records(id,actor_operator_id,action,subject_identifier,subject_id,created_at,updated_at)
  SELECT 'issue-recovery:'||NEW.id,NEW.actor_operator_id,NEW.kind,i.identifier,i.id,NEW.created_at,NEW.created_at
  FROM issues i WHERE i.id=NEW.issue_id
  ON CONFLICT(id) DO NOTHING;
END;

CREATE TRIGGER vector_issue_recovery_webhook AFTER INSERT ON issue_activity
WHEN NEW.kind IN ('issue.trashed','issue.restored')
 AND NOT EXISTS(SELECT 1 FROM vector_restore_status WHERE effects_held=1)
BEGIN
  INSERT INTO vector_webhook_events(id,workspace_id,destination_id,event,body,created_at)
  SELECT NEW.id||':'||d.id,t.workspace_id,d.id,
    CASE NEW.kind WHEN 'issue.trashed' THEN 'issue.deleted' ELSE 'issue.restored' END,
    json_object('identifier',i.identifier,'issueId',i.id,'teamId',i.team_id,'occurredAt',NEW.created_at),NEW.created_at
  FROM issues i JOIN teams t ON t.id=i.team_id
  JOIN vector_webhook_destinations d ON d.workspace_id=t.workspace_id AND d.kind='webhook' AND d.enabled=1 AND d.revoked_at IS NULL
  WHERE i.id=NEW.issue_id AND t.is_private=0
    AND EXISTS(SELECT 1 FROM json_each(d.event_kinds)
      WHERE value=CASE NEW.kind WHEN 'issue.trashed' THEN 'issue.deleted' ELSE 'issue.restored' END)
    AND (json_array_length(d.team_ids)=0 OR EXISTS(SELECT 1 FROM json_each(d.team_ids) WHERE value=i.team_id))
  ON CONFLICT(id) DO NOTHING;
END;
