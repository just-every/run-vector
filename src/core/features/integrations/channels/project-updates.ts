export function projectUpdateChannelEvent(db: D1Database, updateId: string) {
  return db.prepare(`INSERT INTO vector_webhook_events(id,workspace_id,destination_id,event,body,created_at)
  SELECT u.id||':'||d.id,p.workspace_id,d.id,'project.updated',
    json_object('eventKind','project.updated','projectId',p.id,'updateId',u.id),u.created_at
  FROM main.project_updates u JOIN projects p ON p.id=u.project_id
  JOIN vector_channel_bindings b ON b.scope='project' AND b.object_id=p.id AND b.workspace_id=p.workspace_id
  JOIN vector_webhook_destinations d ON d.id=b.destination_id AND d.workspace_id=p.workspace_id
  WHERE u.id=? AND d.kind IN('slack','discord') AND d.enabled=1 AND d.revoked_at IS NULL
    AND b.suspended_reason IS NULL AND EXISTS(SELECT 1 FROM json_each(b.events) WHERE value='project.updated')
    AND NOT EXISTS(SELECT 1 FROM vector_restore_status WHERE effects_held=1)
  ON CONFLICT(id) DO NOTHING`).bind(updateId);
}
