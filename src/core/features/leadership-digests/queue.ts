import type { WorkerBindings } from '../../app/bindings';
import { credentialProblem } from '../integrations/channels/settings';
import {
  leadershipWeekIdentity,
  leadershipWeekSlot,
  type DigestClock,
} from '../notifications/digest-calendar';
import { effectsAllowed, eligibleChannels } from './recipients';
import { unheldReceipt, type LeadershipReceipt } from './receipts';

// Compute each distinct personal calendar once. A broken Slack installation
// must not fill every page ahead of email. Recheck credentials at dispatch.
async function calendarWindows(env: WorkerBindings, now: Date) {
  const clocks = (
    await env.DB.prepare(
      `SELECT DISTINCT workspace,channel,timezone,workingHoursStart,workingHoursEnd,workingDays
    FROM (${eligibleChannels})`,
    ).all<Omit<DigestClock, 'workingDays'> & { workspace: string; channel: string; workingDays: string }>()
  ).results;
  const blocked = new Set<string>();
  for (const workspace of new Set(
    clocks.filter((row) => row.channel === 'slack').map((row) => row.workspace),
  )) {
    if (await credentialProblem(env, 'slack:' + workspace)) blocked.add(workspace);
  }
  return JSON.stringify(
    clocks.map((row) => {
      const clock = { ...row, workingDays: JSON.parse(row.workingDays) };
      const slot = leadershipWeekSlot(now, clock);
      const ready = row.channel === 'email' || !blocked.has(row.workspace);
      return { ...row, week: slot ?? leadershipWeekIdentity(now, clock), slot, ready };
    }),
  );
}
const eligible = `WITH eligible AS (
  SELECT c.*,w.value->>'slot' slot,w.value->>'week' week,w.value->>'ready' ready
    FROM (${eligibleChannels}) c LEFT JOIN json_each(?) w
      ON w.value->>'workspace'=c.workspace AND w.value->>'channel'=c.channel
      AND w.value->>'timezone'=c.timezone AND w.value->>'workingDays'=c.workingDays
      AND w.value->>'workingHoursStart'=c.workingHoursStart AND w.value->>'workingHoursEnd'=c.workingHoursEnd
)`;

export async function leadershipPage(env: WorkerBindings, now: Date, limit: number) {
  const db = env.DB,
    at = now.toISOString(),
    calendar = await calendarWindows(env, now);
  // Keep the unique week fence, but never re-attempt an occupied reservation.
  await db
    .prepare(
      `${eligible}
    INSERT OR IGNORE INTO leadership_digest_receipts
      (id,workspace_id,recipient_id,slot,channel,status,preference_revision,created_at,updated_at)
    SELECT 'leadership-'||lower(hex(randomblob(16))),e.workspace,e.id,e.slot,e.channel,'pending',e.revision,?,?
    FROM eligible e WHERE e.slot IS NOT NULL AND ${effectsAllowed}
      AND NOT EXISTS(SELECT 1 FROM leadership_digest_receipts r WHERE r.workspace_id=e.workspace
        AND r.recipient_id=e.id AND r.slot=e.slot AND r.channel=e.channel)
      AND EXISTS(SELECT 1 FROM initiatives i WHERE i.workspace_id=e.workspace AND
        (i.owner_operator_id=e.id OR EXISTS(SELECT 1 FROM subject_subscriptions s
          WHERE s.operator_id=e.id AND s.subject_type='initiative' AND s.subject_id=i.id)))`,
    )
    .bind(calendar, at, at)
    .run();

  // Exclude cooldown, quiet hours and active leases before taking a page.
  // Interleave first sends and retries, oldest first within each group.
  const due = (
    await db
      .prepare(
        `${eligible}, receipts AS (
    SELECT * FROM leadership_digest_receipts WHERE ${unheldReceipt}
      AND (status='pending' OR status='retry' AND next_attempt_at<=? OR channel='slack' AND status='claimed')
  )
  SELECT r.* FROM receipts r JOIN eligible e ON e.id=r.recipient_id AND e.slot=r.slot AND e.channel=r.channel AND e.revision=r.preference_revision
    LEFT JOIN integration_deliveries d ON d.namespace=r.workspace_id AND d.id=r.id
    WHERE e.ready=1 AND (d.id IS NULL OR d.state='queued' AND d.next_at<=? AND d.attempts<d.max_attempts)
      AND NOT EXISTS(SELECT 1 FROM vector_webhook_restore_holds h WHERE h.namespace=r.workspace_id AND h.id=r.id)
      AND NOT EXISTS(SELECT 1 FROM vector_webhook_erasures h WHERE h.namespace=r.workspace_id AND h.id=r.id)
    ORDER BY row_number() OVER(PARTITION BY r.channel,r.attempts>0 ORDER BY r.created_at,r.id),r.created_at,r.id LIMIT ?`,
      )
      .bind(calendar, at, Date.now(), limit)
      .all<LeadershipReceipt>()
  ).results;
  return { due, calendar };
}

export async function cancelUnsent(db: D1Database, calendar: string, at: string) {
  // Cancellation also covers cooling retries. Never interpret a live or
  // terminal integration attempt as evidence that a post was not made.
  await db
    .prepare(
      `${eligible}
    UPDATE leadership_digest_receipts AS r SET status='suppressed',claim_token=NULL,updated_at=?,
      reason=CASE WHEN EXISTS(SELECT 1 FROM eligible e WHERE e.id=r.recipient_id AND e.channel=r.channel
        AND e.revision=r.preference_revision AND e.week>r.slot) THEN 'week_expired' ELSE 'no_longer_eligible' END
    WHERE (r.status='pending' OR r.status='retry' AND r.next_attempt_at<=? OR r.channel='slack' AND r.status='claimed')
      AND ${effectsAllowed} AND NOT EXISTS(SELECT 1 FROM leadership_digest_restore_holds h WHERE h.receipt_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM eligible e WHERE e.id=r.recipient_id AND e.channel=r.channel
        AND e.revision=r.preference_revision AND (e.week IS NULL OR e.week<=r.slot))
      AND NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace=r.workspace_id
        AND d.id=r.id AND d.state<>'queued')`,
    )
    .bind(calendar, at, at)
    .run();
}

export async function expiredSlack(db: D1Database) {
  return (
    await db
      .prepare(
        `SELECT leadership_digest_receipts.* FROM leadership_digest_receipts
    JOIN integration_deliveries d ON d.namespace=workspace_id AND d.id=leadership_digest_receipts.id
    JOIN integration_attempts a ON a.namespace=d.namespace AND a.delivery_id=d.id AND a.id=d.claim AND a.number=d.attempts
    WHERE status='claimed' AND channel='slack' AND ${unheldReceipt} AND d.state='sending' AND d.claim_until<=?
      AND a.finished_at IS NULL AND a.outcome IS NULL
      AND NOT EXISTS(SELECT 1 FROM vector_webhook_restore_holds h WHERE h.namespace=d.namespace AND h.id=d.id)
    ORDER BY d.claim_until,d.id LIMIT 20`,
      )
      .bind(Date.now())
      .all<LeadershipReceipt>()
  ).results;
}

// Mirror completed attempts in one guarded write, including interrupted ticks.
// A changed preference cannot suppress an outcome already recorded by Base.
export async function reconcileSlack(db: D1Database, at: string) {
  await db
    .prepare(
      `UPDATE leadership_digest_receipts AS r SET
      status=CASE WHEN d.state='rejected' THEN 'failed' ELSE d.state END,
      attempts=d.attempts,claim_token=NULL,reason=NULL,next_attempt_at=NULL,updated_at=?
    FROM integration_deliveries d WHERE d.namespace=r.workspace_id AND d.id=r.id
      AND r.status='claimed' AND r.channel='slack' AND r.claim_token IS NOT NULL
      AND d.state IN ('rejected','uncertain','accepted')
      AND NOT EXISTS(SELECT 1 FROM leadership_digest_restore_holds h WHERE h.receipt_id=r.id)`,
    )
    .bind(at)
    .run();
}
