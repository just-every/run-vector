import { reminderCalendar } from "../due-reminders/calendar";
import { updatePeriods } from "./calendar";
import type { UpdateKind, UpdateSchedule } from "./schema";
import { updateSubjects } from "./subjects";

export type ScheduledUpdate = {
  subject_kind: UpdateKind;
  subject_id: string;
  workspace_id: string;
  cadence: UpdateSchedule["cadence"];
  weekday: number;
  starts_on: string;
  revision: number;
  covered_on: string | null;
  timezone: string;
  reminder_time: string;
  recipient: string;
};

export const coveredPeriod = `(SELECT MAX(p.period_on) FROM status_updates p
  WHERE p.subject_kind=s.subject_kind AND p.subject_id=s.subject_id
    AND p.workspace_id=s.workspace_id AND p.schedule_revision=s.revision)`;

export const scheduledUpdateSource = `FROM update_schedules s
  JOIN (${updateSubjects}) u ON u.kind=s.subject_kind AND u.id=s.subject_id AND u.workspace_id=s.workspace_id
  JOIN workspace_settings w ON w.id=s.workspace_id
  WHERE s.cadence IS NOT NULL AND u.eligible=1`;

export const scheduledUpdateFields = `s.*,w.timezone,w.reminder_time,u.recipient,${coveredPeriod} covered_on`;

export function updateProgress(schedule: ScheduledUpdate, now: Date) {
  const { due, next } = updatePeriods(
    schedule,
    reminderCalendar(now, schedule.timezone),
    schedule.reminder_time,
  );
  const missedSince = due && (!schedule.covered_on || schedule.covered_on < due) ? due : null;
  return { missedSince, periodToCover: missedSince ?? next };
}

export async function missedUpdates(db: D1Database, workspace: string, now: Date) {
  const rows = await db.prepare(`SELECT ${scheduledUpdateFields} ${scheduledUpdateSource} AND s.workspace_id=?`)
    .bind(workspace).all<ScheduledUpdate>();
  return new Map(rows.results.map(row => [
    row.subject_kind + ":" + row.subject_id,
    updateProgress(row, now).missedSince,
  ]));
}
