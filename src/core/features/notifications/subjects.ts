/** Native subjects use the request's current visibility projections before paging
 * or counting. Document events are Inbox-only until channel integrations ship. */
export const inboxSubjects=`SELECT n.id,n.event_id eventId,i.identifier,i.title,NULL documentId,NULL projectId,n.actor_name actor,
 (SELECT kind FROM issue_activity WHERE id=n.event_id) sourceEventKind,n.causes_json causesJson,n.created_at createdAt,n.read_at readAt,
 s.until_at snoozedUntil,s.until_change snoozeOnChange,COALESCE(s.returned_at,n.created_at) visibleAt,
 (s.notification_id IS NOT NULL AND s.returned_at IS NULL) snoozed,
 blocked.identifier blockedIdentifier,etaWorkspace.timezone etaTimezone,f.promised_date promisedDate
 FROM notifications n JOIN issues i ON i.id=n.issue_id JOIN teams t ON t.id=i.team_id
 JOIN operators o ON o.id=n.recipient_id AND o.workspace_id=t.workspace_id
 LEFT JOIN notification_snoozes s ON s.notification_id=n.id
 LEFT JOIN blocker_eta_followups f ON f.id=n.id AND f.recipient_id=n.recipient_id AND f.settled_at IS NULL
 LEFT JOIN issues blocked ON blocked.id=f.blocked_issue_id
 LEFT JOIN teams bt ON bt.id=blocked.team_id AND bt.workspace_id=t.workspace_id
 LEFT JOIN workspace_settings etaWorkspace ON etaWorkspace.id=bt.workspace_id
 WHERE n.recipient_id=?
 UNION ALL
 SELECT n.id,n.event_id,'Document',d.title,d.id,NULL,n.actor_name,NULL,'["mention"]',n.created_at,n.read_at,NULL,0,n.created_at,0,NULL,NULL,NULL
 FROM document_notifications n JOIN documents d ON d.id=n.document_id
 JOIN operators o ON o.id=n.recipient_id AND o.workspace_id=d.workspace_id AND o.removed_at IS NULL
 WHERE n.recipient_id=?
 UNION ALL
 SELECT n.id,n.event_id,'Project',p.name,NULL,p.id,n.actor_name,a.kind,'["blocking"]',n.created_at,n.read_at,NULL,0,n.created_at,0,NULL,NULL,NULL
 FROM project_notifications n JOIN projects p ON p.id=n.project_id
 JOIN projects related ON related.id=n.related_project_id
 JOIN project_activity a ON a.id=n.event_id
 JOIN operators o ON o.id=n.recipient_id AND o.workspace_id=p.workspace_id AND o.removed_at IS NULL
 WHERE n.recipient_id=?`;
