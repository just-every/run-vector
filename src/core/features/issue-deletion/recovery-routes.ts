import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnvironment } from '../../app/bindings';
import { readRequestJson } from '../../app/input';
import { IssueAccessError } from '../issues/access';
import { RecoveryError, restoreIssue, trashIssue } from './recovery';
import { canRestore, canTrash, databaseTime, recoverySubject } from './recovery-sql';

const identifier = z.string().regex(/^[A-Z]{2,10}-[1-9][0-9]*$/);
const trashInput = z.object({ expectedVersion: z.number().int().positive(), confirmed: z.literal(true) }).strict();

export function addIssueRecoveryRoutes(app: Hono<AppEnvironment>) {
  app.post('/issues/:identifier/trash', async c => {
    const parsed = trashInput.safeParse(await readRequestJson(c.req.raw));
    const key = c.req.param('identifier');
    if (!parsed.success || !identifier.safeParse(key).success) return c.json({ error: 'invalid_request' }, 400);
    try {
      return c.json(await trashIssue(c.env.DB, c.get('operatorId'), key, parsed.data.expectedVersion));
    } catch (error) {
      return recoveryFailure(c, error);
    }
  });
  app.post('/issues/:identifier/restore', async c => {
    const key = c.req.param('identifier');
    if (!identifier.safeParse(key).success) return c.json({ error: 'invalid_request' }, 400);
    try {
      return c.json(await restoreIssue(c.env.DB, c.get('operatorId'), { identifier: key }));
    } catch (error) {
      return recoveryFailure(c, error);
    }
  });
  app.get('/settings/recently-deleted', async c => {
    const actor = c.get('operatorId');
    const teamId = c.req.query('team');
    const [settings, issues] = await c.env.DB.batch([
      c.env.DB.prepare(`SELECT COALESCE(s.retention_days,30) retentionDays,
        COALESCE(s.members_delete_team_issues,0) membersDeleteTeamIssues
        FROM operators reader LEFT JOIN issue_deletion_settings s ON s.workspace_id=reader.workspace_id
        WHERE reader.id=? AND reader.removed_at IS NULL`).bind(actor),
      c.env.DB.prepare(`SELECT i.identifier,i.title,i.version,t.name team,(SELECT name FROM operators WHERE id=deleted.deleted_by) deletedBy,deleted.deleted_at deletedAt,
        deleted.purge_at purgeAt
        ${recoverySubject}
        AND deleted.purge_at>${databaseTime} AND (?2 IS NULL OR t.id=?2)
        AND ${canRestore} ORDER BY deleted.deleted_at DESC, i.identifier`).bind(actor, teamId ?? null),
    ]);
    const policy = settings.results[0] as { retentionDays: number; membersDeleteTeamIssues: number } | undefined;
    if (!policy) return c.json({ error: 'unauthenticated' }, 401);
    return c.json({ ...policy, issues: issues.results });
  });
  for (const [path, schema, column, allowed] of [
    ['retention', z.object({ value: z.number().int().min(7).max(90) }).strict(), 'retention_days', "role='owner'"],
    ['member-deletion', z.object({ value: z.boolean() }).strict(), 'members_delete_team_issues', "role IN('owner','admin')"],
  ] as const) {
    app.patch('/settings/recently-deleted/' + path, async c => {
      const input = schema.safeParse(await readRequestJson(c.req.raw));
      if (!input.success) return c.json({ error: 'invalid_request' }, 400);
      const result = await c.env.DB.prepare(`INSERT INTO issue_deletion_settings(workspace_id,${column})
        SELECT workspace_id,? FROM operators WHERE id=? AND removed_at IS NULL AND ${allowed}
        ON CONFLICT(workspace_id) DO UPDATE SET ${column}=excluded.${column}`)
        .bind(Number(input.data.value), c.get('operatorId')).run();
      if (!result.meta.changes) return c.json({ error: 'forbidden' }, 403);
      return c.json(input.data);
    });
  }
}

function recoveryFailure(c: Context<AppEnvironment>, error: unknown) {
  if (!(error instanceof IssueAccessError || error instanceof RecoveryError)) throw error;
  return c.json({ error: error.code, message: error.message }, error.status);
}

export async function issueDeletionStatus(db: D1Database, actor: string, key: string) {
  return db.prepare(`SELECT deleted.purge_at AS purgeAt,${canRestore} AS canRestore
    ${recoverySubject} AND i.identifier=? AND deleted.purge_at>${databaseTime}`)
    .bind(actor, key).first<{ purgeAt: string; canRestore: number }>();
}

export async function canTrashIssue(db: D1Database, actor: string, key: string) {
  return Boolean(await db.prepare(`SELECT 1 ${recoverySubject} AND i.identifier=? AND deleted.issue_id IS NULL AND ${canTrash}`)
    .bind(actor, key).first());
}
