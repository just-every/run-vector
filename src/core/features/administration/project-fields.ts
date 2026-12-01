import { createUlid } from '../../shared/ids';
import { guard, SettingsError, type AdministrationContext } from './transaction';

export function validateProjectDates(start: string | null, target: string | null) {
  if (start !== null && target !== null && target < start)
    throw new SettingsError('invalid_project_dates', 'Target date must be on or after the start date.', 400);
}
export function projectActivity(ctx: AdministrationContext, id: string, kind: string, previous: unknown, next: unknown) {
  return ctx.db.prepare('INSERT INTO project_activity(id,project_id,actor_operator_id,kind,previous_value_json,next_value_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
    .bind(createUlid(new Date(ctx.at)), id, ctx.actor, kind, JSON.stringify(previous), JSON.stringify(next), ctx.at, ctx.at);
}
export async function readProjectLabelIds(ctx: AdministrationContext, id: string) {
  return (await ctx.db.prepare('SELECT label_id FROM project_labels WHERE project_id=? ORDER BY label_id').bind(id).all<{label_id:string}>()).results.map(l => l.label_id);
}
export function projectLabelWrites(ctx: AdministrationContext, id: string, labels: string[]) {
  return [
    ...labels.map(label => guard(ctx.db, 'EXISTS(SELECT 1 FROM labels WHERE id=? AND workspace_id=? AND projects_enabled=1)', label, ctx.workspace)),
    ctx.db.prepare('DELETE FROM project_labels WHERE project_id=?').bind(id),
    ...labels.map(label => ctx.db.prepare('INSERT INTO project_labels(project_id,label_id,created_at) VALUES(?,?,?)').bind(id, label, ctx.at)),
  ];
}
export function projectFieldActivity(ctx: AdministrationContext, id: string, previous: Record<string, unknown>, next: Record<string, unknown>, combineDates = false) {
  const keys = ['startDate','targetDate','priority','labelIds','color','icon'].filter(key => JSON.stringify(previous[key]) !== JSON.stringify(next[key]));
  const dates = keys.filter(key => key === 'startDate' || key === 'targetDate');
  return [
    ...(combineDates && dates.length ? [projectActivity(ctx, id, 'project.dates_changed', {startDate:previous.startDate,targetDate:previous.targetDate}, {startDate:next.startDate,targetDate:next.targetDate})] : []),
    ...keys.filter(key => !combineDates || key !== 'startDate' && key !== 'targetDate').map(key => projectActivity(ctx, id, `project.${key}_changed`, previous[key], next[key])),
  ];
}

// Activity identity gives planning edits a durable revision without changing
// historical records or the existing per-field activity contract.
export async function projectFieldRevision(db: D1Database, id: string) {
  return (await db.prepare("SELECT count(*) || ':' || coalesce(max(id),'') AS revision FROM project_activity WHERE project_id=?").bind(id).first<string>('revision'))!;
}
export async function projectFieldVersion(row: Record<string, unknown>, labels: string[], revision: string) {
  const fields = ['id','name','description','lead_operator_id','start_date','target_date','priority','color','icon','lifecycle','status_id','archived_at','updated_at'];
  const bytes = new TextEncoder().encode(JSON.stringify([fields.map(key => row[key]), labels, revision]));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2,'0')).join('');
}

