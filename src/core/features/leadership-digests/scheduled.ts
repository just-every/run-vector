import { leadershipPage, cancelUnsent, reconcileSlack, expiredSlack } from './queue';
import type { WorkerBindings } from '../../app/bindings';
import { CLAIM_TIMEOUT_MS, RETRY_WINDOW_MS, type MailResult } from '../notifications/mail';
import { notificationSender } from '../notifications/mail-sender';
import { notificationEmailAvailable } from '../notifications/context';
import { leadershipWeekSlot, leadershipWeekIdentity } from '../notifications/digest-calendar';
import { outboundService } from '../integrations/outbound';
import { credentialProblem } from '../integrations/channels/settings';
import { directDestination } from '../integrations/slack-dm/intent';
import { effectsAllowed, leadershipRecipient } from './recipients';
import { admittedLeadership, settleLeadership, unheldReceipt, type LeadershipReceipt } from './receipts';
export type LeadershipDependencies = {fetch?: typeof fetch; beforeAdmission?: (receipt: LeadershipReceipt)=>Promise<void>; afterSubmission?: ()=>Promise<void>};
/** Durable week reservations precede every effect. Unknown transport outcomes never replay. */
export async function sendLeadershipDigests(env: WorkerBindings, now: Date, dependencies: LeadershipDependencies = {}, busy = false) {
  const db = env.DB, at = now.toISOString();
  if (!await db.prepare(`SELECT ${effectsAllowed} allowed`).first<number>('allowed')) return 0;
  await db.prepare(`UPDATE leadership_digest_receipts SET status='uncertain',claim_token=NULL,reason='claim_expired',updated_at=?
    WHERE channel='email' AND status='claimed' AND claimed_at<? AND ${unheldReceipt}`)
    .bind(at,new Date(now.getTime()-CLAIM_TIMEOUT_MS).toISOString()).run();
  // Recovery is independent of dispatch. A matching expired lease must be
  // reachable even behind an older page of unrelated webhook attempts.
  for (const receipt of await expiredSlack(db)) {
    await slackService(env,receipt,now).recoverExpired();
  }
  // A fresh Slack digest costs about 52 statements, plus 18 at each
  // of four admission points when projecting projects. Target at most
  // ~520 statements here, or ~160 after a busy subscription pass.
  const projects = await db.prepare('SELECT 1 FROM initiative_projects LIMIT 1').first();
  const limit = projects ? (busy ? 1 : 4) : (busy ? 3 : 10);
  const { due, calendar } = await leadershipPage(env, now, limit);
  for (const receipt of due) {
    const person = await leadershipRecipient(db,receipt.recipient_id,receipt.channel);
    if (!person || person.revision!==receipt.preference_revision) {
      await suppressUnsent(db,receipt,at,'no_longer_eligible'); continue;
    }
    if (leadershipWeekIdentity(now,person)>receipt.slot) {
      await suppressUnsent(db,receipt,at,'week_expired'); continue;
    }
    if (leadershipWeekSlot(now,person)!==receipt.slot) continue;
    if (receipt.status!=='claimed') {
      const token=crypto.randomUUID();
      const claimed=await db.prepare(`UPDATE leadership_digest_receipts SET status='claimed',claim_token=?,claimed_at=?,attempts=attempts+1,updated_at=?
        WHERE id=? AND (status='pending' OR status='retry' AND next_attempt_at<=?) AND attempts<3 AND ${effectsAllowed} AND ${unheldReceipt}`)
        .bind(token,at,at,receipt.id,at).run();
      if (!claimed.meta.changes) continue;
      receipt.claim_token=token;receipt.status='claimed';receipt.attempts++;
    }
    if (receipt.channel==='slack') { await deliverSlack(env,receipt,now,dependencies); continue; }
    await dependencies.beforeAdmission?.(receipt);
    const content=await admittedLeadership(env,receipt,now);
    if (!content || !notificationEmailAvailable(env)) {
      await settleLeadership(db,receipt,receipt.claim_token!,'suppressed',now,{reason:'no_longer_eligible'}); continue;
    }
    let result: MailResult;
    try {
      const sender = notificationSender(env, dependencies.fetch);
      if (!sender) throw new Error('Missing notification sender');
      result=await sender.send({deliveryId:receipt.id,from:env.MAIL_FROM!,to:[content.person.email],subject:'Weekly leadership digest',text:content.text}); }
    catch { await settleLeadership(db,receipt,receipt.claim_token!,'uncertain',now,{reason:'submission_uncertain'});continue; }
    await dependencies.afterSubmission?.();
    const rejected=result.status==='rejected'||result.status==='rate_limited';
    const exhausted=receipt.attempts>=3||now.getTime()-Date.parse(receipt.created_at)>=RETRY_WINDOW_MS;
    await settleLeadership(db,receipt,receipt.claim_token!,rejected?(exhausted?'failed':'retry'):result.status==='development'?'accepted':result.status,now,
      {snapshot:['accepted','development'].includes(result.status)?content.snapshot:undefined,reason:rejected?'provider_rejected':result.status==='uncertain'?'submission_uncertain':undefined,
       next:rejected&&!exhausted?new Date(now.getTime()+Math.max(receipt.attempts===1?60_000:300_000,(result.retryAfterSeconds??0)*1000)).toISOString():undefined});
  }
  await reconcileSlack(db,at);
  await cancelUnsent(db,calendar,at);
  return due.length;
}
// A competing tick can claim a pending receipt or start a post under the same
// receipt token. Check both ledgers in the write, including before first enqueue.
async function suppressUnsent(db: D1Database, receipt: LeadershipReceipt, at: string, reason: 'no_longer_eligible'|'week_expired') {
  await db.prepare(`UPDATE leadership_digest_receipts SET status='suppressed',reason=?,claim_token=NULL,updated_at=?
    WHERE id=? AND status=? AND claim_token IS ? AND ${unheldReceipt} AND ${effectsAllowed}
    AND NOT EXISTS(SELECT 1 FROM integration_deliveries d WHERE d.namespace=leadership_digest_receipts.workspace_id
      AND d.id=leadership_digest_receipts.id AND d.state<>'queued')`)
    .bind(reason,at,receipt.id,receipt.status,receipt.claim_token).run();
}
// The scheduled instant selects the week and content. Claims and backoff use elapsed wall time.
function slackService(env: WorkerBindings, receipt: LeadershipReceipt, now: Date) {
  return outboundService(env,receipt.workspace_id,Date.now,[],{id:receipt.id,scheduledTime:now});
}
async function deliverSlack(env: WorkerBindings, receipt: LeadershipReceipt, now: Date, dependencies: LeadershipDependencies) {
  if (await credentialProblem(env,'slack:'+receipt.workspace_id)) return;
  const service=slackService(env,receipt,now);
  const existing=await env.DB.prepare('SELECT state FROM integration_deliveries WHERE namespace=? AND id=?').bind(receipt.workspace_id,receipt.id).first<{state:string}>();
  if (!existing) {
    await dependencies.beforeAdmission?.(receipt);
    if (!await admittedLeadership(env,receipt,now)) {
      await suppressUnsent(env.DB,receipt,now.toISOString(),'no_longer_eligible');return;
    }
    await service.enqueue({id:receipt.id,tenant:receipt.workspace_id,destinationId:directDestination,event:'leadership.digest',protocol:'slack_dm',body:'{"leadershipDigest":true}'},
      {maxAttempts:3,retryDelaysMs:[60_000,300_000]});
  }
  await service.dispatch(receipt.id);
}
