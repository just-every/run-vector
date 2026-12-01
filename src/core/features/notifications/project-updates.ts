import { activeRecipient } from "./events";
import { projectUpdateVisible } from "../roles/visibility-sql";

export function projectUpdateNotices(db: D1Database, updateId: string) {
  return db.prepare(`WITH RECURSIVE initiatives_for_project(id, parent_id, workspace_id) AS (
    SELECT n.id,n.parent_id,n.workspace_id FROM main.project_updates u
    JOIN main.projects p ON p.id=u.project_id
    JOIN main.initiative_projects link ON link.project_id=p.id
    JOIN main.initiatives n ON n.id=link.initiative_id AND n.workspace_id=p.workspace_id
    WHERE u.id=?
    UNION
    SELECT parent.id,parent.parent_id,parent.workspace_id FROM initiatives_for_project child
    JOIN main.initiatives parent ON parent.id=child.parent_id AND parent.workspace_id=child.workspace_id
  )
  INSERT INTO project_update_notifications(id,update_id,recipient_id)
  SELECT lower(hex(randomblob(16))),u.id,o.id
  FROM main.project_updates u JOIN main.projects p ON p.id=u.project_id
  JOIN main.operators o ON o.workspace_id=p.workspace_id
  WHERE u.id=? AND o.id<>u.author_id AND ${activeRecipient}
    AND ${projectUpdateVisible('o','u.audience','p')}
    AND NOT EXISTS(SELECT 1 FROM notification_type_mutes m WHERE m.operator_id=o.id AND m.kind='project_update')
    AND EXISTS(SELECT 1 FROM subject_subscriptions s WHERE s.operator_id=o.id AND (
      (s.subject_type='project' AND s.subject_id=p.id) OR
      (s.subject_type='initiative' AND s.subject_id IN(SELECT id FROM initiatives_for_project))
    ))
    AND NOT EXISTS(SELECT 1 FROM vector_restore_status WHERE effects_held=1)`)
    .bind(updateId, updateId);
}
