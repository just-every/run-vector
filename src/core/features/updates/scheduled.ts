import { auditStatement } from "../audit/producer";
import { activeRecipient } from "../notifications/events";
import { coveredPeriod, scheduledUpdateFields, scheduledUpdateSource, updateProgress, type ScheduledUpdate } from "./progress";
import { recipientCanUpdate, updateSubjects } from "./subjects";

const effectsReady = `NOT EXISTS(SELECT 1 FROM vector_restore_status WHERE effects_held=1)
  AND NOT EXISTS(SELECT 1 FROM vector_http_restore)
  AND NOT EXISTS(SELECT 1 FROM rer_portability_state WHERE applying=1)`;

export async function sendUpdateReminders({ DB: db }: { DB: D1Database }, now: Date) {
  const schedules = await db.prepare(`SELECT ${scheduledUpdateFields},
    (SELECT MAX(r.period_on) FROM update_reminders r WHERE r.subject_kind=s.subject_kind
      AND r.subject_id=s.subject_id AND r.workspace_id=s.workspace_id) reminded_on
    ${scheduledUpdateSource} AND ${effectsReady}`)
    .all<ScheduledUpdate & { reminded_on: string | null }>();
  for (const schedule of schedules.results) {
    const { missedSince } = updateProgress(schedule, now);
    if (missedSince && (!schedule.reminded_on || schedule.reminded_on < missedSince)) await claim(db, schedule, missedSince, now.toISOString());
  }
}

/** A unique due date is the receipt and the Inbox item. Audit only the winning insert. */
async function claim(db: D1Database, schedule: ScheduledUpdate, due: string, at: string) {
  const id = crypto.randomUUID().replaceAll("-", "");
  const audit = auditStatement({
    workspace: schedule.workspace_id,
    actor: "update_reminders",
    kind: "automation",
    action: "update_reminder.delivered",
    subject: schedule.subject_id,
    at,
    condition: { sql: "EXISTS(SELECT 1 FROM update_reminders WHERE id=?)", params: [id] },
  });
  await db.batch([
    db.prepare(`INSERT INTO update_reminders(id,workspace_id,subject_kind,subject_id,period_on,recipient_id,created_at)
      SELECT ?,s.workspace_id,s.subject_kind,s.subject_id,?,o.id,?
      FROM update_schedules s
      JOIN (${updateSubjects}) u ON u.kind=s.subject_kind AND u.id=s.subject_id AND u.workspace_id=s.workspace_id
      JOIN workspace_settings w ON w.id=s.workspace_id
      JOIN operators o ON o.id=u.recipient AND o.workspace_id=w.id
      WHERE s.subject_kind=? AND s.subject_id=? AND s.workspace_id=? AND s.revision=?
        AND w.timezone=? AND w.reminder_time=? AND o.id=? AND u.eligible=1
        AND ${activeRecipient} AND o.suspended_at IS NULL AND ${recipientCanUpdate}
        AND COALESCE(${coveredPeriod},'')<?
        AND ${effectsReady}
        AND NOT EXISTS(SELECT 1 FROM update_reminders r WHERE r.subject_kind=s.subject_kind
          AND r.subject_id=s.subject_id AND r.workspace_id=s.workspace_id AND r.period_on>=?)
      ON CONFLICT(subject_kind,subject_id,period_on) DO NOTHING`)
      .bind(id, due, at, schedule.subject_kind, schedule.subject_id, schedule.workspace_id,
        schedule.revision, schedule.timezone, schedule.reminder_time, schedule.recipient, due, due),
    db.prepare(audit.sql).bind(...audit.params),
  ]);
}
