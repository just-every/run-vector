import { z } from 'zod';
import { createUlid } from '../../shared/ids';
import { projectCategories, projectCategory, projectStatusFields, type ProjectCategory, type ProjectStatus } from '../projects/status';
import { administrationId } from './schema';
import { administrationContext, audit, commit, guard, SettingsError, type AdministrationContext } from './transaction';

export const projectStatusCreate = projectStatusFields.extend({
  category: projectCategory,
  description: projectStatusFields.shape.description.default(''),
});
export const projectStatusUpdate = projectStatusFields.partial().refine(input => Object.keys(input).length > 0);
export const projectStatusMove = z.object({ direction: z.enum(['up', 'down']) }).strict();
export const projectStatusRemove = z.object({ destinationStatusId: administrationId }).strict();

const columns = 'id,category,name,color,description,position';

export async function readProjectStatuses(db: D1Database, workspace: string) {
  const { results } = await db.prepare(`SELECT ${columns} FROM project_statuses WHERE workspace_id=? ORDER BY position,id`)
    .bind(workspace).all<ProjectStatus>();
  return results.sort((a, b) => projectCategories.indexOf(a.category) - projectCategories.indexOf(b.category));
}

export async function requireProjectStatus(ctx: AdministrationContext, selection: { id: string } | { category: ProjectCategory }) {
  const byId = 'id' in selection;
  const status = await ctx.db.prepare(`SELECT ${columns} FROM project_statuses
    WHERE workspace_id=? AND ${byId ? 'id' : 'category'}=? ORDER BY position,id LIMIT 1`)
    .bind(ctx.workspace, byId ? selection.id : selection.category).first<ProjectStatus>();
  if (!status) throw new SettingsError('project_status_not_found', 'Choose an available workspace project status.', 404);
  return status;
}

export function projectStatusGuard(ctx: AdministrationContext, status: ProjectStatus) {
  return guard(ctx.db, `EXISTS(SELECT 1 FROM project_statuses
    WHERE workspace_id=? AND id=? AND category=? AND name COLLATE BINARY=? AND color=? AND description=? AND position=?)`,
  ctx.workspace, status.id, status.category, status.name, status.color, status.description, status.position);
}

export async function createProjectStatus(db: D1Database, actor: string, input: z.output<typeof projectStatusCreate>) {
  const ctx = await administrationContext(db, actor);
  const id = createUlid(new Date(ctx.at));
  await commit(ctx, [
    ctx.db.prepare(`INSERT INTO project_statuses(id,workspace_id,category,name,color,description,position)
      SELECT ?,?,?,?,?,?,coalesce(max(position)+1,0) FROM project_statuses WHERE workspace_id=? AND category=?`)
      .bind(id, ctx.workspace, input.category, input.name, input.color, input.description, ctx.workspace, input.category),
    ...audit(ctx, 'project_status.created', id, input.name, null, input),
  ]);
}

export async function updateProjectStatus(db: D1Database, actor: string, id: string, input: z.output<typeof projectStatusUpdate>) {
  const ctx = await administrationContext(db, actor);
  const old = await requireProjectStatus(ctx, { id });
  const next = { ...old, ...input };
  await commit(ctx, [
    projectStatusGuard(ctx, old),
    ctx.db.prepare('UPDATE project_statuses SET name=?,color=?,description=? WHERE workspace_id=? AND id=?')
      .bind(next.name, next.color, next.description, ctx.workspace, id),
    ...audit(ctx, 'project_status.updated', id, next.name, old, next),
  ]);
}

export async function moveProjectStatus(db: D1Database, actor: string, id: string, direction: 'up' | 'down') {
  const ctx = await administrationContext(db, actor);
  const allStatuses = await readProjectStatuses(ctx.db, ctx.workspace);
  const old = allStatuses.find(status => status.id === id);
  if (!old) throw new SettingsError('project_status_not_found', 'Choose an available workspace project status.', 404);
  const statuses = allStatuses.filter(status => status.category === old.category);
  const index = statuses.findIndex(status => status.id === id);
  const neighbor = statuses[index + (direction === 'up' ? -1 : 1)];
  if (!neighbor) throw new SettingsError('project_status_order', 'This status cannot move in that direction.', 409);
  await commit(ctx, [
    projectStatusGuard(ctx, old), projectStatusGuard(ctx, neighbor),
    ctx.db.prepare('UPDATE project_statuses SET position=CASE id WHEN ? THEN ? ELSE ? END WHERE workspace_id=? AND id IN (?,?)')
      .bind(id, neighbor.position, old.position, ctx.workspace, id, neighbor.id),
    ...audit(ctx, 'project_status.reordered', id, old.name, { position: old.position }, { position: neighbor.position }),
  ]);
}

export async function removeProjectStatus(db: D1Database, actor: string, id: string, destinationId: string) {
  const ctx = await administrationContext(db, actor);
  const old = await requireProjectStatus(ctx, { id });
  const destination = await requireProjectStatus(ctx, { id: destinationId });
  if (destination.id === id || destination.category !== old.category)
    throw new SettingsError('project_status_destination', 'Choose another status in the same category. Every category needs a status.', 409);
  await commit(ctx, [
    projectStatusGuard(ctx, old), projectStatusGuard(ctx, destination),
    ctx.db.prepare('UPDATE projects SET status_id=?,updated_at=? WHERE workspace_id=? AND status_id=?')
      .bind(destination.id, ctx.at, ctx.workspace, id),
    ctx.db.prepare('DELETE FROM project_statuses WHERE workspace_id=? AND id=?').bind(ctx.workspace, id),
    ...audit(ctx, 'project_status.removed', id, old.name, old, { destinationStatusId: destination.id }),
  ]);
}
