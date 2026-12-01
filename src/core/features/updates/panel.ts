import { createUlid } from "../../shared/ids";
import { reminderCalendar } from "../due-reminders/calendar";
import { IntegrationError } from "../integrations/errors";
import { settingsActor } from "../settings/repository";
import { firstDue } from "./calendar";
import { updateDraft } from "./draft";
import { coveredPeriod, updateProgress } from "./progress";
import type { UpdateKind, UpdateSchedule, UpdateInput, UpdatesPanelData } from "./schema";
import { canWriteUpdate, updateSubjects } from "./subjects";

async function panelAccess(db: D1Database, actor: string, kind: UpdateKind, id: string) {
  const { workspace_id: workspace, role } = await settingsActor(db, actor);
  if (kind === "initiative" && role === "guest") throw new IntegrationError(403, "forbidden");
  const row = await db.prepare(`SELECT u.eligible,u.recipient,${canWriteUpdate("u.recipient")} writable,
    w.timezone,w.reminder_time,s.cadence,s.weekday,s.starts_on,s.revision,${coveredPeriod} covered_on
    FROM (${updateSubjects}) u JOIN workspace_settings w ON w.id=u.workspace_id
    JOIN operators o ON o.id=? AND o.workspace_id=w.id AND o.removed_at IS NULL
    LEFT JOIN update_schedules s ON s.subject_kind=u.kind AND s.subject_id=u.id AND s.workspace_id=w.id
    WHERE u.kind=? AND u.id=? AND u.workspace_id=?
      AND (o.role<>'guest' OR NOT EXISTS(
        SELECT 1 FROM main.issues i WHERE i.project_id=u.id AND i.id NOT IN (SELECT id FROM issues)
      ))`)
    .bind(actor, kind, id, workspace).first<{
      eligible: number; recipient: string; writable: number; timezone: string; reminder_time: string;
      cadence: UpdateSchedule["cadence"] | null; weekday: number | null; starts_on: string | null;
      revision: number | null; covered_on: string | null;
    }>();
  if (!row) throw new IntegrationError(404, "not_found", "The update panel is unavailable.");
  return { ...row, workspace, workspace_id: workspace, subject_kind: kind, subject_id: id };
}

function dueProgress(row: Awaited<ReturnType<typeof panelAccess>>, now: Date) {
  if (!row.eligible || !row.cadence || !row.starts_on || !row.weekday || !row.revision) return null;
  return updateProgress({ ...row, cadence: row.cadence, starts_on: row.starts_on, weekday: row.weekday, revision: row.revision }, now);
}

export async function readUpdatesPanel(db: D1Database, actor: string, kind: UpdateKind, id: string): Promise<UpdatesPanelData> {
  const now = new Date();
  const row = await panelAccess(db, actor, kind, id);
  const { results: updates } = await db.prepare(`SELECT p.id,p.status,p.body,p.created_at createdAt,
    CASE WHEN o.removed_at IS NULL OR o.suspended_at IS NOT NULL THEN o.name ELSE 'Removed operator' END author
    FROM status_updates p JOIN operators o ON o.id=p.author_id AND o.workspace_id=p.workspace_id
    WHERE p.workspace_id=? AND p.subject_kind=? AND p.subject_id=?
    ORDER BY p.created_at DESC,p.id DESC LIMIT 20`)
    .bind(row.workspace, kind, id).all<UpdatesPanelData["updates"][number]>();
  const draft = row.writable
    ? await updateDraft(db, kind, id, row.workspace, row.timezone, updates[0]?.createdAt ?? null, now) : null;
  const current = await panelAccess(db, actor, kind, id);
  return {
    schedule: row.cadence && row.weekday ? { cadence: row.cadence, weekday: row.weekday } : null,
    missedSince: dueProgress(row, now)?.missedSince ?? null,
    time: row.reminder_time, timezone: row.timezone, canWrite: !!current.writable, draft: current.writable ? draft : null, updates,
  };
}

// Every write uses the current visible subject and current role/lead inside SQL,
// in addition to the native API mutation adapter's session and role fences.
const writableSubject = `FROM (${updateSubjects}) u JOIN operators o
  ON o.id=? AND o.workspace_id=u.workspace_id AND o.removed_at IS NULL
  WHERE u.kind=? AND u.id=? AND u.workspace_id=? AND ${canWriteUpdate("u.recipient")}`;

export async function saveUpdateSchedule(
  db: D1Database, actor: string, kind: UpdateKind, id: string, schedule: UpdateSchedule | null,
) {
  const row = await panelAccess(db, actor, kind, id);
  if (!row.writable) throw new IntegrationError(403, "forbidden");
  const starts = schedule
    ? firstDue(schedule, reminderCalendar(new Date(), row.timezone), row.reminder_time) : null;
  const result = await db.prepare(`INSERT INTO update_schedules(workspace_id,subject_kind,subject_id,cadence,weekday,starts_on,revision)
    SELECT u.workspace_id,u.kind,u.id,?,?,?,1 ${writableSubject}
    AND EXISTS(SELECT 1 FROM workspace_settings w WHERE w.id=u.workspace_id AND w.timezone=? AND w.reminder_time=?)
    ON CONFLICT(subject_kind,subject_id) DO UPDATE
    SET cadence=excluded.cadence,weekday=excluded.weekday,starts_on=excluded.starts_on,revision=update_schedules.revision+1
    WHERE update_schedules.revision=? AND update_schedules.workspace_id=excluded.workspace_id
      AND (update_schedules.cadence IS NOT excluded.cadence OR update_schedules.weekday IS NOT excluded.weekday)`)
    .bind(schedule?.cadence ?? null, schedule?.weekday ?? null, starts, actor, kind, id, row.workspace,
      row.timezone, row.reminder_time, row.revision).run();
  const panel = await readUpdatesPanel(db, actor, kind, id);
  if (!result.meta.changes && (!panel.canWrite || panel.schedule?.cadence !== schedule?.cadence ||
      panel.schedule?.weekday !== schedule?.weekday))
    throw new IntegrationError(409, "update_schedule_changed", "Reload the update schedule and try again.");
  return panel;
}

export async function postStatusUpdate(
  db: D1Database, actor: string, kind: UpdateKind, id: string, input: UpdateInput,
) {
  const row = await panelAccess(db, actor, kind, id);
  if (!row.writable) throw new IntegrationError(403, "forbidden");
  const now = new Date();
  const period = dueProgress(row, now)?.periodToCover ?? null;
  const result = await db.prepare(`INSERT INTO status_updates
    (id,workspace_id,subject_kind,subject_id,author_id,status,body,created_at,schedule_revision,period_on)
    SELECT ?,u.workspace_id,u.kind,u.id,o.id,?,?,?,?,? ${writableSubject}
    AND u.eligible=?
    AND EXISTS(SELECT 1 FROM workspace_settings w WHERE w.id=u.workspace_id AND w.timezone=? AND w.reminder_time=?)
    AND (SELECT revision FROM update_schedules s WHERE s.subject_kind=u.kind AND s.subject_id=u.id AND s.workspace_id=u.workspace_id) IS ?`)
    .bind(createUlid(now), input.status, input.body, now.toISOString(), period ? row.revision : null, period,
      actor, kind, id, row.workspace, row.eligible, row.timezone, row.reminder_time, row.revision).run();
  if (!result.meta.changes)
    throw new IntegrationError(409, "update_subject_changed", "Reload the update panel and try again.");
  return readUpdatesPanel(db, actor, kind, id);
}
