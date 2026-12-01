import { createUlid } from '../../shared/ids';
import { IssueAccessError } from '../issues/access';
import { recordCommittedUndo, undoSessionHash } from '../issue-undo/context';
import { UndoError } from '../issue-undo/schema';
import { canRestore, canTrash, databaseTime, recoverySubject } from './recovery-sql';

export class RecoveryError extends Error {
  constructor(readonly code: string, message: string, readonly status: 403 | 409 | 410) { super(message); }
}

export async function trashIssue(db: D1Database, actor: string, identifier: string, version: number) {
  const sessionHash = await undoSessionHash(db);
  if (!sessionHash) throw new IssueAccessError('unauthenticated', 'Sign in again.', 401);
  const id = createUlid(new Date());
  const deadline = "strftime('%Y-%m-%dT%H:%M:%fZ',deleted_at,'+10 seconds')";
  const [inserted, updated] = await db.batch([
    db.prepare(`INSERT INTO recently_deleted_issues(issue_id,deleted_by,deleted_at,purge_at,action_id,version)
      SELECT i.id,reader.id,${databaseTime},
        strftime('%Y-%m-%dT%H:%M:%fZ','now','+'||COALESCE(settings.retention_days,30)||' days'),?,i.version+1
      ${recoverySubject} AND i.identifier=? AND deleted.issue_id IS NULL AND i.version=? AND ${canTrash}
      AND NOT EXISTS(SELECT 1 FROM main.issue_duplicates WHERE canonical_issue_id=i.id)
      RETURNING deleted_at AS deletedAt,purge_at AS purgeAt`).bind(id, actor, identifier, version),
    db.prepare(`UPDATE issues SET version=version+1,updated_at=${databaseTime}
      WHERE id=(SELECT issue_id FROM recently_deleted_issues WHERE action_id=?) RETURNING version`).bind(id),
    db.prepare(`INSERT INTO issue_activity(id,issue_id,actor_operator_id,kind,next_value_json,created_at,updated_at)
      SELECT action_id,issue_id,deleted_by,'issue.trashed',
        json_object('undo',json_object('workspaceId',owner.workspace_id, 'sessionHash',?, 'expiresAt',${deadline})),
        deleted_at,deleted_at FROM recently_deleted_issues JOIN main.operators owner ON owner.id=deleted_by
        WHERE action_id=?`).bind(sessionHash, id),
  ]);
  const row = inserted.results[0] as { deletedAt: string; purgeAt: string } | undefined;
  if (!row) {
    const current = await db.prepare(`SELECT i.version, ${canTrash} allowed
      ${recoverySubject} AND i.identifier=? AND deleted.issue_id IS NULL`)
      .bind(actor, identifier).first<{ version: number; allowed: number }>();
    if (!current) throw new IssueAccessError('not_found', 'Issue is unavailable.', 404);
    if (!current.allowed) throw new RecoveryError('forbidden', 'You can only delete issues you created.', 403);
    if (current.version !== version) throw new RecoveryError('stale_version', 'The issue changed. Review its current version before deleting.', 409);
    throw new RecoveryError('canonical_has_duplicates', 'Repoint or undo the duplicates before deleting this issue.', 409);
  }
  recordCommittedUndo(db, { actionId: id, identifiers: [identifier], expiresAt: Date.parse(row.deletedAt) + 10_000 });
  return { identifier, version: (updated.results[0] as { version: number }).version, purgeAt: row.purgeAt };
}

export async function restoreIssue(db: D1Database, actor: string, selector: { identifier: string } | { actionId: string; sessionHash: string }) {
  const undo = 'actionId' in selector;
  if (undo && !await db.prepare(`SELECT 1 FROM main.recently_deleted_issues d JOIN main.issue_activity a ON a.id=d.action_id
    WHERE d.action_id=? AND d.deleted_by=? AND json_extract(a.next_value_json,'$.undo.sessionHash')=?`)
    .bind(selector.actionId, actor, selector.sessionHash).first()) return null;
  const subject = undo ? 'deleted.action_id=?' : 'i.identifier=?';
  const key = undo ? selector.actionId : selector.identifier;
  const undoActivity = `main.issue_activity a WHERE a.id=deleted.action_id AND a.actor_operator_id=reader.id
    AND json_extract(a.next_value_json,'$.undo.sessionHash')=?`;
  const undoCurrent = `AND i.version=deleted.version AND EXISTS(SELECT 1 FROM ${undoActivity}
    AND json_extract(a.next_value_json,'$.undo.expiresAt')>${databaseTime}
    AND NOT EXISTS(SELECT 1 FROM main.issue_activity newer WHERE newer.actor_operator_id=reader.id
      AND json_extract(newer.next_value_json,'$.undo.workspaceId')=reader.workspace_id AND newer.rowid>a.rowid))`;
  const filter = `${recoverySubject} AND ${subject} AND deleted.issue_id IS NOT NULL`;
  const at = new Date();
  const restored = createUlid(at);
  const [activity, updated] = await db.batch([
    db.prepare(`INSERT INTO issue_activity(id,issue_id,actor_operator_id,kind,next_value_json,created_at,updated_at)
      SELECT ?,i.id,reader.id,'issue.restored',${undo ? "json_object('undoOf',deleted.action_id)" : 'NULL'},?,?
      ${filter} AND ${canRestore} AND deleted.purge_at>${databaseTime} ${undo ? undoCurrent : ''}
      RETURNING issue_id`).bind(restored, at.toISOString(), at.toISOString(), actor, key, ...(undo ? [selector.sessionHash] : [])),
    db.prepare(`UPDATE issues SET version=version+1,updated_at=?,
        cycle_id=CASE WHEN EXISTS(SELECT 1 FROM main.cycles WHERE id=issues.cycle_id AND closed_at IS NOT NULL) THEN NULL ELSE cycle_id END
      WHERE id=(SELECT issue_id FROM main.issue_activity WHERE id=?) RETURNING identifier,version`).bind(at.toISOString(), restored),
    db.prepare('DELETE FROM recently_deleted_issues WHERE issue_id=(SELECT issue_id FROM main.issue_activity WHERE id=?)').bind(restored),
  ]);
  if (activity.results.length) return updated.results[0] as { identifier: string; version: number };
  const current = await db.prepare(`SELECT ${canRestore} allowed,deleted.purge_at<=${databaseTime} expired
    ${undo ? `,(SELECT json_extract(a.next_value_json,'$.undo.expiresAt')<=${databaseTime} FROM ${undoActivity}) undoExpired` : ''}
    ${filter}`).bind(...(undo ? [selector.sessionHash] : []), actor, key)
    .first<{ allowed: number; expired: number; undoExpired?: number | null }>();
  if (undo) {
    if (!current || !current.allowed || current.undoExpired == null) return null;
    if (current.undoExpired) throw new UndoError('undo_expired', 'The 10-second Undo window has ended.', 410);
    throw new UndoError('undo_conflict', 'This deletion changed or a newer action is available.', 409);
  }
  if (!current) throw new IssueAccessError('not_found', 'Deleted issue is unavailable.', 404);
  if (!current.allowed) throw new RecoveryError('forbidden', 'You can only restore issues you deleted.', 403);
  if (current.expired) throw new RecoveryError('retention_expired', 'The restoration period has ended.', 410);
  throw new RecoveryError('restore_conflict', 'The deletion changed. Refresh and try again.', 409);
}
