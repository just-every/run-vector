import { mutationDatabase } from '../auth/mutation-database';
import { reminderCalendar } from '../due-reminders/calendar';
import { requireIssueAccess } from '../issues/access';
import { SettingsError } from '../settings/repository';
import { blockerEtaRequest, type BlockerEtaList } from './blocker-eta-schema';
import { blockerPairs, currentBlockerEta, eligibleBlockerPair, etaNotMuted } from './blocker-eta-sql';

export async function blockerEtas(db: D1Database, actor: string, identifier: string): Promise<BlockerEtaList> {
  const issue = await requireIssueAccess(db, identifier, actor);
  const result = await db.prepare(`SELECT blocker.identifier,f.id,f.promised_date promisedDate,f.settled_at settledAt
    FROM ${blockerPairs} LEFT JOIN blocker_eta_followups f ON ${currentBlockerEta}
    WHERE blocked.id=? AND requester.id=? AND (f.id IS NOT NULL OR (${eligibleBlockerPair}))
    ORDER BY blocker.identifier`)
    .bind(issue.id, actor).all<BlockerEtaList['blockers'][number]>();
  return { blockers: result.results };
}

export async function askForBlockerEta(db: D1Database, actor: string, identifier: string, blocker: string) {
  db = mutationDatabase(db, actor);
  const requestId = crypto.randomUUID().replaceAll('-', '');
  const pair = `blocked.identifier=? AND blocker.identifier=? AND requester.id=?`;
  const existing = `EXISTS(SELECT 1 FROM blocker_eta_followups f WHERE ${currentBlockerEta})`;
  const [notice] = await db.batch([
    db.prepare(`INSERT INTO notifications(id,event_id,issue_id,recipient_id,actor_id,actor_name,causes_json,created_at)
      SELECT ?,?,blocker.id,o.id,requester.id,requester.name,'["reminder"]',?
      FROM ${blockerPairs} WHERE ${pair} AND ${eligibleBlockerPair} AND NOT ${existing} AND ${etaNotMuted}
      RETURNING id`).bind(requestId, blockerEtaRequest + requestId, new Date().toISOString(), identifier, blocker, actor),
    db.prepare(`INSERT INTO blocker_eta_followups(id,blocked_issue_id,blocking_issue_id,requester_id,recipient_id)
      SELECT n.id,blocked.id,blocker.id,requester.id,o.id FROM ${blockerPairs}
      JOIN notifications n ON n.id=? WHERE ${pair}`).bind(requestId, identifier, blocker, actor),
  ]);
  const state = await blockerEtas(db, actor, identifier);
  if (!notice.results.length && !state.blockers.some(row => row.identifier === blocker && row.id))
    throw new SettingsError('eta_unavailable', 'An ETA request could not be sent for this blocker.', 409);
  return state;
}

export async function promiseBlockerEta(db: D1Database, actor: string, id: string, promisedDate: string) {
  db = mutationDatabase(db, actor);
  const available = `FROM ${blockerPairs} JOIN blocker_eta_followups f ON ${currentBlockerEta}
    WHERE f.id=? AND f.recipient_id=? AND f.settled_at IS NULL AND ${eligibleBlockerPair}`;
  const timezone = await db.prepare(`SELECT ws.timezone ${available}`).bind(id, actor).first<string>('timezone');
  if (!timezone) throw unavailable();
  if (promisedDate <= reminderCalendar(new Date(), timezone).date)
    throw new SettingsError('invalid_date', 'Choose a future date in the workspace time zone.', 400);
  const result = await db.prepare(`UPDATE blocker_eta_followups SET promised_date=?
    WHERE id IN(SELECT f.id ${available} AND ws.timezone=?) RETURNING id`)
    .bind(promisedDate, id, actor, timezone).all();
  if (!result.results.length) throw unavailable();
}

export async function stopBlockerEta(db: D1Database, actor: string, identifier: string, id: string) {
  db = mutationDatabase(db, actor);
  const result = await db.prepare(`DELETE FROM blocker_eta_followups WHERE id IN(
    SELECT f.id FROM blocker_eta_followups f JOIN issues blocked ON blocked.id=f.blocked_issue_id
    JOIN issues blocker ON blocker.id=f.blocking_issue_id
    WHERE f.id=? AND f.requester_id=? AND blocked.assignee_operator_id=? AND blocked.identifier=?
  ) RETURNING id`).bind(id, actor, actor, identifier).all();
  if (!result.results.length) throw unavailable();
  return blockerEtas(db, actor, identifier);
}

function unavailable() {
  return new SettingsError('eta_not_found', 'This ETA follow-up is no longer available.', 404);
}
