import { administrationContext, commit, guard, SettingsError } from '../administration/transaction';
import { auditStatement } from '../audit/producer';
import { readTemplate } from '../issue-templates/repository';
import { createUlid } from '../../shared/ids';
import { addDays } from '../cycle-schedule/calendar';
import { localClock } from './calendar';
import { seriesInput, type SeriesInput, type SeriesRecord } from './schema';

export type SeriesRow = {
  id: string;
  workspace_id: string;
  team_id: string;
  operator_id: string;
  configuration_json: string;
  state: SeriesRecord['state'];
  version: number;
  anchor_day: string;
  starts_at: string;
  last_slot: string | null;
  last_issue_id: string | null;
  last_outcome: SeriesRecord['lastOutcome'];
  failed_slot: string | null;
  restore_held: number;
  timezone: string;
};

type VisibleSeriesRow = SeriesRow & { project_unavailable: number };

const scopedSeries = `SELECT s.*,w.timezone,
  (json_type(s.configuration_json,'$.projectId')='text' AND NOT EXISTS(
    SELECT 1 FROM projects p WHERE p.id=json_extract(s.configuration_json,'$.projectId') AND p.workspace_id=s.workspace_id
  )) AS project_unavailable,
  EXISTS(SELECT 1 FROM recurring_issue_restore_holds h WHERE h.series_id=s.id) AS restore_held
  FROM recurring_issue_series s JOIN workspace_settings w ON w.id=s.workspace_id`;

export const seriesConfiguration = (row: SeriesRow) => seriesInput.parse(JSON.parse(row.configuration_json));
const record = (row: VisibleSeriesRow): SeriesRecord => ({
  ...seriesConfiguration(row), id: row.id, version: row.version, state: row.state,
  lastSlot: row.last_slot, lastOutcome: row.last_outcome, failedSlot: row.failed_slot, restoreHeld: Boolean(row.restore_held),
  ...(row.project_unavailable ? { projectId: null } : {}),
  projectUnavailable: Boolean(row.project_unavailable),
});

async function teamContext(db: D1Database, actor: string, team: string) {
  const ctx = await administrationContext(db, actor);
  const target = await db.prepare(`SELECT w.timezone,t.archived_at FROM teams t
    JOIN workspace_settings w ON w.id=t.workspace_id WHERE t.id=? AND w.id=?`)
    .bind(team, ctx.workspace).first<{ timezone: string; archived_at: string | null }>();
  if (!target) throw new SettingsError('not_found', 'Team is unavailable.', 404);
  return { ...ctx, ...target };
}

async function readSeries(db: D1Database, workspace: string, team: string, id: string) {
  const row = await db.prepare(scopedSeries + ' WHERE s.workspace_id=? AND s.team_id=? AND s.id=?')
    .bind(workspace, team, id).first<VisibleSeriesRow>();
  if (!row) throw new SettingsError('not_found', 'Recurring series is unavailable.', 404);
  return row;
}

export async function listSeries(db: D1Database, actor: string, team: string) {
  const ctx = await teamContext(db, actor, team);
  const rows = (await db.prepare(scopedSeries + ` WHERE s.workspace_id=? AND s.team_id=?
    ORDER BY s.created_at DESC,s.id DESC`).bind(ctx.workspace, team).all<VisibleSeriesRow>()).results;
  return { timezone: ctx.timezone, series: rows.map(record) };
}

async function configurationGuards(db: D1Database, ctx: Awaited<ReturnType<typeof teamContext>>, team: string, input: SeriesInput) {
  if (ctx.archived_at) throw new SettingsError('invalid_request', 'Unarchive the team before scheduling new issues.', 400);
  const template = await readTemplate(db, ctx.actor, input.templateId);
  if (template.teamId && template.teamId !== team)
    throw new SettingsError('invalid_request', 'Choose a template for this team or the workspace.', 400);
  const predicates = [
    'EXISTS(SELECT 1 FROM teams WHERE id=? AND workspace_id=? AND archived_at IS NULL)',
    'EXISTS(SELECT 1 FROM workspace_settings WHERE id=? AND timezone=?)',
    'EXISTS(SELECT 1 FROM issue_templates WHERE id=? AND workspace_id=? AND version=?)',
  ];
  const values = [team, ctx.workspace, ctx.workspace, ctx.timezone, template.id, ctx.workspace, template.version];
  if (input.projectId) {
    predicates.push('EXISTS(SELECT 1 FROM projects WHERE id=? AND workspace_id=? AND archived_at IS NULL)');
    values.push(input.projectId, ctx.workspace);
  }
  if (input.assigneeOperatorId) {
    predicates.push('EXISTS(SELECT 1 FROM operators WHERE id=? AND workspace_id=? AND removed_at IS NULL)');
    values.push(input.assigneeOperatorId, ctx.workspace);
  }
  const condition = predicates.join(' AND ');
  if (!await db.prepare('SELECT (' + condition + ') AS available').bind(...values).first<number>('available'))
    throw new SettingsError('invalid_request', 'A selected template, project, or assignee is unavailable.', 400);
  return guard(db, condition, ...values);
}

function editGuard(db: D1Database, row: SeriesRow, version: number) {
  if (row.state === 'ended') throw new SettingsError('series_ended', 'This recurring series has ended.', 409);
  return guard(db, "EXISTS(SELECT 1 FROM recurring_issue_series WHERE id=? AND version=? AND state<>'ended')", row.id, version);
}

export async function saveSeries(db: D1Database, actor: string, team: string, input: SeriesInput, id?: string, version?: number) {
  const ctx = await teamContext(db, actor, team);
  const previous = id ? await readSeries(db, ctx.workspace, team, id) : null;
  const eligibility = await configurationGuards(ctx.db, ctx, team, input);
  const sameCadence = previous && JSON.stringify(input.cadence) === JSON.stringify(seriesConfiguration(previous).cadence);
  const clock = localClock(new Date(ctx.at), ctx.timezone);
  const nextDay = input.time < clock.time ? addDays(clock.day, 1) : clock.day;
  const anchor = sameCadence ? previous.anchor_day : nextDay;
  const seriesId = previous?.id ?? createUlid(new Date(ctx.at));
  const configuration = JSON.stringify(input);
  const writes = [eligibility];
  if (previous) {
    writes.push(editGuard(ctx.db, previous, version!), ctx.db.prepare(`UPDATE recurring_issue_series
      SET configuration_json=?,anchor_day=?,operator_id=?,starts_at=?,updated_at=?,failed_slot=NULL,version=version+1 WHERE id=?`)
      .bind(configuration, anchor, actor, ctx.at, ctx.at, seriesId));
  } else {
    writes.push(ctx.db.prepare(`INSERT INTO recurring_issue_series
      (id,workspace_id,team_id,operator_id,configuration_json,state,anchor_day,starts_at,created_at,updated_at)
      VALUES(?,?,?,?,?,'active',?,?,?,?)`).bind(seriesId, ctx.workspace, team, actor, configuration, anchor, ctx.at, ctx.at, ctx.at));
  }
  const audit = auditStatement({workspace:ctx.workspace,actor,subject:seriesId,at:ctx.at,
    action:previous ? 'automation.recurring.series_updated' : 'automation.recurring.series_created'});
  await commit(ctx, [...writes,ctx.db.prepare(audit.sql).bind(...audit.params)]);
  return record(await readSeries(db, ctx.workspace, team, seriesId));
}

export async function changeSeriesState(db: D1Database, actor: string, team: string, id: string, version: number, action: 'pause' | 'resume' | 'end') {
  const ctx = await teamContext(db, actor, team);
  const row = await readSeries(db, ctx.workspace, team, id);
  const writes = [editGuard(ctx.db, row, version)];
  const state = { pause: 'paused', resume: 'active', end: 'ended' }[action];
  if (action === 'resume') writes.push(await configurationGuards(ctx.db, ctx, team, seriesConfiguration(row)));
  writes.push(ctx.db.prepare(`UPDATE recurring_issue_series SET state=?,operator_id=?,starts_at=?,updated_at=?,
    version=version+1 WHERE id=?`).bind(state, action === 'resume' ? actor : row.operator_id, ctx.at, ctx.at, id));
  writes.push(ctx.db.prepare('DELETE FROM recurring_issue_restore_holds WHERE series_id=?').bind(id));
  const audit = auditStatement({workspace:ctx.workspace,actor,subject:id,at:ctx.at,action:'automation.recurring.' + action});
  await commit(ctx, [...writes,ctx.db.prepare(audit.sql).bind(...audit.params)]);
  return record(await readSeries(db, ctx.workspace, team, id));
}
