import { z } from 'zod';
import type { Hono } from 'hono';
import type { AppEnvironment } from '../../app/bindings';
import { readRequestJson } from '../../app/input';
import { createUlid } from '../../shared/ids';
import { administrationId } from '../administration/schema';
import { IntegrationError } from '../integrations/errors';
import { projectPrivateTeams, projectUpdateVisible } from '../roles/visibility-sql';
import { projectUpdateInput, type ProjectUpdate } from './update-schema';

const canPost = `p.archived_at IS NULL AND (
  o.role IN ('owner','admin') OR (o.role='member' AND (p.lead_operator_id=o.id OR EXISTS(
    SELECT 1 FROM issues i JOIN team_members m ON m.team_id=i.team_id
    WHERE i.project_id=p.id AND m.operator_id=o.id)))
) AND ${projectUpdateVisible('o', "'[]'", 'p')}`;

const updateColumns = `u.id,u.status,u.body,u.target_date AS targetDate,
  u.created_at AS createdAt,o.name AS author`;

export async function projectUpdates(db: D1Database, projectId: string, actor: string) {
  const [latest, access] = await db.batch([
    db.prepare(`SELECT ${updateColumns} FROM project_updates u
      LEFT JOIN operators o ON o.id=u.author_id WHERE u.project_id=?
      ORDER BY u.created_at DESC,u.id DESC LIMIT 1`).bind(projectId),
    db.prepare(`SELECT (${canPost}) AS allowed FROM projects p
      JOIN operators o ON o.workspace_id=p.workspace_id
      WHERE p.id=? AND o.id=? AND o.removed_at IS NULL`).bind(projectId, actor),
  ]);
  return {
    latestProjectUpdate: (latest.results[0] as ProjectUpdate | undefined) ?? null,
    canPostProjectUpdate: (access.results[0] as {allowed:number}|undefined)?.allowed === 1,
  };
}

async function postProjectUpdate(db: D1Database, actor: string, projectId: string, input: z.infer<typeof projectUpdateInput>) {
  const now = new Date();
  const [write, read] = await db.batch([
    db.prepare(`INSERT INTO project_updates(id,project_id,author_id,request_id,status,body,target_date,audience,created_at)
      SELECT ?,p.id,o.id,?,?,?,p.target_date,(SELECT json_group_array(team_id) FROM (${projectPrivateTeams('p')} ORDER BY team_id)),?
      FROM projects p JOIN operators o ON o.workspace_id=p.workspace_id
      WHERE p.id=? AND o.id=? AND o.removed_at IS NULL AND ${canPost}
      ON CONFLICT(project_id,request_id) DO NOTHING`)
      .bind(createUlid(now), input.requestId, input.status, input.body, now.toISOString(), projectId, actor),
    db.prepare(`SELECT ${updateColumns},u.author_id AS authorId,(${canPost}) AS allowed
      FROM projects p JOIN operators o ON o.workspace_id=p.workspace_id AND o.id=? AND o.removed_at IS NULL
      LEFT JOIN project_updates u ON u.project_id=p.id AND u.request_id=? WHERE p.id=?`)
      .bind(actor, input.requestId, projectId),
  ]);
  const row = read.results[0] as (ProjectUpdate & {authorId: string; allowed: number}) | undefined;
  if (!row) throw new IntegrationError(404, 'not_found', 'Project is unavailable.');
  const { authorId, allowed, ...update } = row;
  if (!allowed) throw new IntegrationError(403, 'forbidden', 'You cannot post updates to this project.');
  if (!update.id || authorId !== actor || update.status !== input.status || update.body !== input.body)
    throw new IntegrationError(409, 'project_update_conflict', 'This update request cannot be reused.');
  return { update, created: !!write.meta.changes };
}

export function addProjectUpdateRoutes(app: Hono<AppEnvironment>) {
  app.post('/projects/:id/updates', async c => {
    const id = administrationId.safeParse(c.req.param('id'));
    const input = projectUpdateInput.safeParse(await readRequestJson(c.req.raw));
    if (!id.success || !input.success)
      return c.json({ error: 'invalid_request', message: 'Choose a status and enter an update.' }, 400);
    const { update, created } = await postProjectUpdate(c.env.DB, c.get('operatorId'), id.data, input.data);
    return c.json(update, created ? 201 : 200);
  });
}
