import { visibleTeam } from '../roles/visibility-sql';

export const databaseTime = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";

export const recoverySubject = `FROM main.issues i
  JOIN main.teams t ON t.id=i.team_id
  JOIN main.operators reader ON reader.workspace_id=t.workspace_id AND reader.id=? AND reader.removed_at IS NULL
  LEFT JOIN main.recently_deleted_issues deleted ON deleted.issue_id=i.id
  LEFT JOIN main.issue_deletion_settings settings ON settings.workspace_id=t.workspace_id
  WHERE ${visibleTeam('reader', 'i.team_id')}`;

export const canTrash = `(reader.role IN ('owner','admin') OR (reader.role='member' AND (
  settings.members_delete_team_issues=1 OR EXISTS(SELECT 1 FROM main.issue_activity created
  WHERE created.issue_id=i.id AND created.kind IN ('issue.created','issue.copied_from') AND created.actor_operator_id=reader.id))))`;
export const canRestore = "(reader.role IN ('owner','admin') OR (reader.role='member' AND deleted.deleted_by=reader.id))";

export function trashAccessStatement(db: D1Database, actor: string, identifier: string) {
  return db.prepare(`SELECT 1 allowed ${recoverySubject}
    AND i.identifier=? AND deleted.issue_id IS NULL AND ${canTrash}`).bind(actor, identifier);
}
