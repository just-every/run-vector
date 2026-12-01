import { localTimeToInstant } from '../administration/calendar';
import { reminderCalendar } from '../due-reminders/calendar';
import { shiftDay } from '../project-report/chronology';
import { createUlid } from '../../shared/ids';
import { projectActivity, projectFieldRevision } from '../administration/project-fields';
import { administrationContext, commit, guard, ownedRow, SettingsError } from '../administration/transaction';
import { undoSessionHash } from '../issue-undo/context';
import { settingsActor } from '../settings/repository';
import { deletedProjectsSchema, projectUndoLifetime } from './schema';

const missing = () => new SettingsError('not_found', 'Project is unavailable.', 404);
const conflict = () => new SettingsError('stale_project_deletion', 'This deletion has changed or expired. Refresh Recently deleted.', 409);
const forbidden = () => new SettingsError('forbidden', 'Your workspace role does not allow this action.', 403);

async function retention(db: D1Database, workspace: string) {
  const settings = await db.prepare('SELECT project_retention_days AS days,timezone FROM workspace_settings WHERE id=?')
    .bind(workspace).first<{ days: number; timezone: string }>();
  if (!settings) throw missing();
  return settings;
}

export async function deleteProject(source: D1Database, actor: string, id: string) {
  const ctx = await administrationContext(source, actor);
  await ownedRow(ctx, 'projects', id);
  const {db, workspace, at} = ctx;
  const [{days, timezone}, session, revision] = await Promise.all([
    retention(db, workspace), undoSessionHash(source), projectFieldRevision(db, id),
  ]);
  const now = new Date(at);
  const deletionId = createUlid(now);
  const local = reminderCalendar(now, timezone);
  const deadline = localTimeToInstant(shiftDay(local.date, days) + 'T' + local.time, timezone, "schedule");
  const purgeAt = new Date(Date.parse(deadline) + now.getUTCSeconds() * 1000 + now.getUTCMilliseconds()).toISOString();
  await commit(ctx, [
    guard(db, `EXISTS(SELECT 1 FROM projects WHERE id=? AND workspace_id=?)
      AND EXISTS(SELECT 1 FROM workspace_settings WHERE id=? AND project_retention_days=? AND timezone=?)
      AND (SELECT count(*) || ':' || coalesce(max(id),'') FROM project_activity WHERE project_id=?)=?`,
      id, workspace, workspace, days, timezone, id, revision),
    db.prepare('INSERT INTO project_deletions(project_id,deletion_id,actor_id,session_hash,deleted_at,purge_at) VALUES(?,?,?,?,?,?)')
      .bind(id, deletionId, actor, session, at, purgeAt),
    db.prepare('INSERT INTO project_deleted_memberships(issue_id,project_id,milestone_id) SELECT id,project_id,milestone_id FROM main.issues WHERE project_id=?')
      .bind(id),
    db.prepare(`INSERT INTO issue_activity(id,issue_id,actor_operator_id,kind,previous_value_json,next_value_json,created_at,updated_at)
      SELECT substr(?,1,10)||upper(hex(randomblob(8))),id,?,'project.removed',
        'null',json_object('projectId',NULL,'milestoneId',NULL),?,?
      FROM main.issues WHERE project_id=?`).bind(deletionId, actor, at, at, id),
    db.prepare('UPDATE issues SET project_id=NULL,milestone_id=NULL,version=version+1,updated_at=? WHERE project_id=?').bind(at, id),
    projectActivity(ctx, id, 'project.deleted', null, null),
    db.prepare(`INSERT INTO audit_records(id,actor_operator_id,action,subject_identifier,subject_id,created_at,updated_at,workspace_id)
      VALUES(?,?,'project.removed',?,?,?,?,?)`).bind(deletionId, actor, id, id, at, at, workspace),
  ]);
  return session ? { projectId: id, deletionId, expiresAt: now.getTime() + projectUndoLifetime } : null;
}

export async function listDeletedProjects(db: D1Database, actor: string) {
  const access = await settingsActor(db, actor);
  if (!['owner', 'admin', 'member'].includes(access.role)) throw forbidden();
  const [{days}, {results: projects}] = await Promise.all([
    retention(db, access.workspace_id),
    db.prepare(`SELECT p.id,p.name,d.deletion_id AS deletionId,o.name AS deletedBy,d.deleted_at AS deletedAt,d.purge_at AS purgeAt
      FROM project_deletions d JOIN main.projects p ON p.id=d.project_id LEFT JOIN operators o ON o.id=d.actor_id
      WHERE p.workspace_id=? AND d.purge_at>?
      AND (? IN('owner','admin') OR (p.lead_operator_id=? AND d.actor_id=?))
      ORDER BY d.deleted_at DESC,d.deletion_id DESC`)
      .bind(access.workspace_id, new Date().toISOString(), access.role, actor, actor).all(),
  ]);
  return deletedProjectsSchema.parse({ days, projects });
}

export async function saveProjectRetention(db: D1Database, actor: string, days: number) {
  const ctx = await administrationContext(db, actor);
  await commit(ctx, [
    ctx.db.prepare('UPDATE workspace_settings SET project_retention_days=? WHERE id=?').bind(days, ctx.workspace),
  ]);
}

type Deletion = { deletion_id: string; actor_id: string; session_hash: string | null; deleted_at: string; purge_at: string; lead_operator_id: string };
export async function restoreProject(source: D1Database, actor: string, id: string, deletionId: string, undo: boolean) {
  const ctx = await administrationContext(source, actor);
  const {db, workspace, at} = ctx;
  const access = await settingsActor(db, actor);
  const deleted = await db.prepare(`SELECT d.*,p.lead_operator_id FROM project_deletions d
    JOIN main.projects p ON p.id=d.project_id WHERE p.id=? AND p.workspace_id=?`).bind(id, workspace).first<Deletion>();
  if (!deleted) {
    if (undo && await db.prepare('SELECT 1 FROM projects WHERE id=? AND workspace_id=?').bind(id, workspace).first()) throw conflict();
    throw missing();
  }
  if (access.role === 'member' && (deleted.actor_id !== actor || deleted.lead_operator_id !== actor)) throw forbidden();
  if (undo && (deleted.actor_id !== actor || !deleted.session_hash || deleted.session_hash !== await undoSessionHash(source))) throw forbidden();
  if (deleted.deletion_id !== deletionId || at >= deleted.purge_at
    || (undo && Date.parse(at) >= Date.parse(deleted.deleted_at) + projectUndoLifetime)) throw conflict();

  await commit(ctx, [
    guard(db, 'EXISTS(SELECT 1 FROM project_deletions WHERE project_id=? AND deletion_id=?)', id, deletionId),
    db.prepare('DELETE FROM project_deletions WHERE project_id=?').bind(id),
    db.prepare(`INSERT INTO issue_activity(id,issue_id,actor_operator_id,kind,previous_value_json,next_value_json,created_at,updated_at)
      SELECT substr(?,1,10)||upper(hex(randomblob(8))),m.issue_id,?,'project.restored',
        json_object('projectId',NULL,'milestoneId',NULL),json_object('projectId',m.project_id,'milestoneId',m.milestone_id),?,?
      FROM project_deleted_memberships m JOIN main.issues i ON i.id=m.issue_id WHERE m.project_id=? AND i.project_id IS NULL`)
      .bind(createUlid(new Date(at)), actor, at, at, id),
    db.prepare(`UPDATE issues SET project_id=?,milestone_id=(SELECT milestone_id FROM project_deleted_memberships WHERE issue_id=issues.id),
      version=version+1,updated_at=? WHERE project_id IS NULL AND id IN(SELECT issue_id FROM project_deleted_memberships WHERE project_id=?)`)
      .bind(id, at, id),
    db.prepare('DELETE FROM project_deleted_memberships WHERE project_id=?').bind(id),
    projectActivity(ctx, id, 'project.restored', null, null),
  ]);
  return { projectId: id };
}
