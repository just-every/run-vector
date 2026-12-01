import { createUlid } from '../../shared/ids';
import { administrationContext, SettingsError } from '../administration/transaction';

const due = `d.purge_at<=? AND NOT EXISTS(SELECT 1 FROM vector_restore_status WHERE effects_held=1)
  AND NOT EXISTS(SELECT 1 FROM vector_http_restore)`;

async function purge(db: D1Database, projectId: string, workspace: string, deletionId: string, now: Date, actor?: string) {
  const at = now.toISOString();
  const auditId = createUlid(now);
  const [receipt] = await db.batch([
    db.prepare(`INSERT INTO audit_records(id,actor_operator_id,action,subject_identifier,subject_id,created_at,updated_at,workspace_id)
      SELECT ?,?,'project.purged',p.id,p.id,?,?,p.workspace_id FROM project_deletions d
      JOIN main.projects p ON p.id=d.project_id WHERE p.id=? AND p.workspace_id=? AND d.deletion_id=?
      AND ${actor ? 'd.purge_at>? AND EXISTS(SELECT 1 FROM recently_deleted_projects visible WHERE visible.id=p.id)' : due}`)
      .bind(auditId, actor ?? null, at, at, projectId, workspace, deletionId, at),
    db.prepare('DELETE FROM project_activity WHERE project_id=? AND EXISTS(SELECT 1 FROM audit_records WHERE id=?)').bind(projectId, auditId),
    db.prepare('DELETE FROM projects WHERE id=? AND EXISTS(SELECT 1 FROM audit_records WHERE id=?)').bind(projectId, auditId),
  ]);
  return receipt.meta.changes > 0;
}

export async function permanentlyDeleteProject(db: D1Database, actor: string, projectId: string, deletionId: string) {
  const ctx = await administrationContext(db, actor);
  if (!await ctx.db.prepare('SELECT 1 FROM recently_deleted_projects WHERE id=?').bind(projectId).first())
    throw new SettingsError('not_found', 'Project is unavailable.', 404);
  if (!await purge(ctx.db, projectId, ctx.workspace, deletionId, new Date(ctx.at), actor))
    throw new SettingsError('stale_project_deletion', 'This deletion has changed. Refresh Recently deleted.', 409);
  return { projectId };
}

export async function purgeExpiredProjects(db: D1Database, now: Date) {
  const {results} = await db.prepare(`SELECT p.id,p.workspace_id,d.deletion_id FROM project_deletions d
    JOIN projects p ON p.id=d.project_id WHERE ${due} ORDER BY d.purge_at,d.project_id LIMIT 100`)
    .bind(now.toISOString()).all<{ id: string; workspace_id: string; deletion_id: string }>();
  for (const project of results) await purge(db, project.id, project.workspace_id, project.deletion_id, now);
}
