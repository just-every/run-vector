import type { WorkerBindings } from '../../app/bindings';
import { guard, SettingsError } from '../administration/transaction';
import { auditStatement } from '../audit/producer';
import { AuthorityChangedError, isMutationAccessError, mutationDatabase, RestoreReservationError, VisibilityChangedError } from '../auth/mutation-database';
import { IssueMutationError } from '../issues/errors';
import { IssueAccessError } from '../issues/access';
import { addDays } from '../cycle-schedule/calendar';
import { applyIssueTemplate } from '../issue-templates/application';
import { readTemplate } from '../issue-templates/repository';
import { configureNotifications } from '../notifications/context';
import { actionAuthority } from '../roles/enforcement';
import { visibilityDatabase } from '../roles/visibility-database';
import { localClock, matchesCadence } from './calendar';
import { seriesConfiguration, type SeriesRow } from './repository';
import { ZodError } from 'zod';

type Outcome = NonNullable<SeriesRow['last_outcome']>;

// The physical row is intentional: moving an occurrence to another team in the
// same workspace must not cause a duplicate, even if its new team is private.
const previousOpen = `EXISTS(SELECT 1 FROM main.issues i JOIN main.teams t ON t.id=i.team_id
  JOIN main.workflow_statuses status ON status.id=i.status_id
  WHERE i.id=? AND t.workspace_id=? AND status.category NOT IN ('completed','canceled','duplicate'))`;

function eligibility(row: SeriesRow, slot: string, open: boolean | null) {
  const condition = `EXISTS(SELECT 1 FROM recurring_issue_series s JOIN main.teams t ON t.id=s.team_id AND t.workspace_id=s.workspace_id
    JOIN workspace_settings w ON w.id=t.workspace_id WHERE s.id=? AND s.version=? AND s.state='active'
    AND s.last_slot IS ? AND (s.last_slot IS NULL OR s.last_slot<?) AND t.archived_at IS NULL AND w.timezone=?
    AND NOT EXISTS(SELECT 1 FROM recurring_issue_restore_holds h WHERE h.series_id=s.id))
    AND NOT EXISTS(SELECT 1 FROM vector_http_restore)`;
  const values: (string | number | null)[] = [row.id,row.version,row.last_slot,slot,row.timezone];
  if (open === null) return {condition,values};
  return {condition: condition + (open ? ' AND ' : ' AND NOT ') + previousOpen,
    values: [...values,row.last_issue_id,row.workspace_id]};
}

async function isEligible(db: D1Database, row: SeriesRow, slot: string, open: boolean | null) {
  const {condition, values} = eligibility(row,slot,open);
  return await db.prepare('SELECT (' + condition + ') AS eligible').bind(...values).first<number>('eligible') === 1;
}

function receipt(db: D1Database, row: SeriesRow, slot: string, now: Date, outcome: Outcome, open: boolean | null, issueId?: string) {
  const {condition,values} = eligibility(row,slot,open);
  const audit = auditStatement({workspace:row.workspace_id,actor:row.id,kind:'automation',
    action:'automation.recurring.' + outcome,subject:issueId ?? row.id,at:now.toISOString()});
  return [
    guard(db,condition,...values),
    db.prepare(`UPDATE recurring_issue_series SET last_slot=?,last_outcome=?,last_issue_id=COALESCE(?,last_issue_id),
      failed_slot=CASE WHEN failed_slot<=? THEN NULL ELSE failed_slot END
      WHERE id=?`).bind(slot,outcome,issueId ?? null,slot,row.id),
    db.prepare(audit.sql).bind(...audit.params),
  ];
}

async function recordFailure(db: D1Database, row: SeriesRow, slot: string) {
  const {condition,values} = eligibility(row,slot,null);
  await db.prepare(`UPDATE recurring_issue_series SET failed_slot=? WHERE id=?
    AND (failed_slot IS NULL OR failed_slot<?) AND ${condition}`)
    .bind(slot,row.id,slot,...values).run();
}

async function settle(db: D1Database, row: SeriesRow, slot: string, now: Date, outcome: 'blocked' | 'skipped_open', open: boolean | null) {
  try { await db.batch(receipt(db,row,slot,now,outcome,open)); }
  catch (error) {
    if (await isEligible(db,row,slot,open)) throw error;
  }
}

async function runSeries(env: WorkerBindings, row: SeriesRow, now: Date, clock: ReturnType<typeof localClock>) {
  const { DB } = env;
  const input = seriesConfiguration(row);
  if (clock.time < input.time || !matchesCadence(clock.day,row.anchor_day,input.cadence)) return;
  const start = localClock(new Date(row.starts_at), row.timezone);
  if (clock.day === start.day && input.time < start.time) return;

  // Recheck the same native role and team visibility as the interactive door.
  const actor = row.operator_id;
  const admission = await actionAuthority(DB,actor,'POST','/settings/teams/:id/recurring-issues',{id:row.team_id},null);
  if (admission.decision !== 'allow' || admission.fence?.workspace !== row.workspace_id) {
    await settle(DB,row,clock.day,now,'blocked',null);
    return;
  }
  const open = input.skipWhileOpen ? await DB.prepare('SELECT ' + previousOpen + ' AS open')
    .bind(row.last_issue_id,row.workspace_id).first<number>('open') === 1 : null;
  if (open) {
    await settle(DB,row,clock.day,now,'skipped_open',true);
    return;
  }

  const db = mutationDatabase(visibilityDatabase(DB, actor),actor,undefined,undefined,admission.fence);
  configureNotifications(db,env);
  try {
    const template = await readTemplate(db,actor,input.templateId);
    await applyIssueTemplate(db,actor,template,{
      teamId:row.team_id,title:template.defaults.title ?? input.name,projectId:input.projectId,
      assigneeOperatorId:input.assigneeOperatorId,
      dueDate:input.dueOffsetDays === null ? null : addDays(clock.day,input.dueOffsetDays),
    },now,{name:'Recurring issue automation',receipt:(binding, parent) => receipt(binding,row,clock.day,now,'created',open,parent.issueId)});
  } catch (error) {
    if (!await isEligible(DB,row,clock.day,open) || error instanceof RestoreReservationError
      || (error instanceof SettingsError && error.code === 'stale_template')) return;
    if (error instanceof SettingsError || error instanceof IssueMutationError || error instanceof IssueAccessError
      || error instanceof ZodError || error instanceof AuthorityChangedError || error instanceof VisibilityChangedError
      || isMutationAccessError(error)) {
      await settle(DB,row,clock.day,now,'blocked',open);
      return;
    }
    throw error;
  }
}

export async function runRecurringIssues(env: WorkerBindings, now: Date) {
  // Cron runs every minute. Only today's slot is eligible, including the first
  // minute after a spring-forward gap. The receipt survives a repeated hour.
  const rows = (await env.DB.prepare(`SELECT s.*,w.timezone,0 AS restore_held FROM recurring_issue_series s
    JOIN teams t ON t.id=s.team_id AND t.workspace_id=s.workspace_id JOIN workspace_settings w ON w.id=s.workspace_id
    WHERE s.state='active' AND s.starts_at<=? AND t.archived_at IS NULL
    AND NOT EXISTS(SELECT 1 FROM recurring_issue_restore_holds h WHERE h.series_id=s.id)
    AND NOT EXISTS(SELECT 1 FROM vector_http_restore)`)
    .bind(now.toISOString()).all<SeriesRow>()).results;
  const clocks = new Map<string, ReturnType<typeof localClock>>();
  for (const row of rows) {
    let clock = clocks.get(row.timezone);
    try {
      clock ??= localClock(now,row.timezone);
      clocks.set(row.timezone,clock);
      if (row.last_slot && row.last_slot >= clock.day) continue;
      await runSeries(env,row,now,clock);
    } catch (error) {
      console.error('Recurring issue occurrence failed; an uncommitted slot remains eligible.',row.id,error instanceof Error ? error.name : 'Error');
      if (clock) {
        try { await recordFailure(env.DB,row,clock.day); }
        catch { console.error('Recurring issue failure could not be recorded.',row.id); }
      }
    }
  }
}
