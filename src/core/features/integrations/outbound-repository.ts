import { IntegrationsRepository } from '../../../../vendor/base/integrations';
/** Restore holds are permanent historical exclusions; review admits only new work. */
export class NativeWebhookRepository extends IntegrationsRepository {
 /** Destinations that cannot sign right now: their queued deliveries wait unsent and never crowd out others. */
 skipDestinations:readonly string[]=[];
 // A digest dispatch must settle its own expired claim even behind an older page.
 recoveryId?:string;
 async due(now:number,limit=20){
  if(!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('Invalid native delivery bound');
  const skip=this.skipDestinations.length?` AND json_extract(d.envelope,'$.destinationId') NOT IN (${this.skipDestinations.map(()=>'?').join(',')})`:'';
  // Only the leadership scheduler can supply the calendar slot for a digest retry.
  return (await this.query(`SELECT d.id FROM integration_deliveries d WHERE d.namespace=? AND d.state='queued' AND d.next_at<=? AND d.attempts<d.max_attempts
    AND json_extract(d.envelope,'$.event') IS NOT 'leadership.digest'
    AND NOT EXISTS(SELECT 1 FROM vector_webhook_restore_holds h WHERE h.namespace=d.namespace AND h.id=d.id) AND NOT EXISTS(SELECT 1 FROM vector_webhook_erasures h WHERE h.namespace=d.namespace AND h.id=d.id)${skip} ORDER BY d.next_at,d.id LIMIT ?`,[now,...this.skipDestinations,limit])).map(row=>String(row.id));
 }
 async claim(id:string,now:number,leaseMs:number){
  if((await this.query('SELECT id FROM vector_webhook_restore_holds WHERE namespace=? AND id=? UNION ALL SELECT id FROM vector_webhook_erasures WHERE namespace=? AND id=?',[id,this.namespace,id])).length)return null;
  return super.claim(id,now,leaseMs);
 }
 async recoverExpired(now:number){
  // Base recovers before listing due work and again on each dispatch. Keep each
  // pass to one page, excluding restored history and contradictory claims first.
  const expired=`JOIN integration_attempts a
    ON a.namespace=d.namespace AND a.id=d.claim AND a.delivery_id=d.id AND a.number=d.attempts
    WHERE d.namespace=? AND d.state='sending' AND d.claim_until<=?
      AND NOT EXISTS(SELECT 1 FROM vector_webhook_restore_holds h WHERE h.namespace=d.namespace AND h.id=d.id)`;
  const unfinished='a.finished_at IS NULL AND a.outcome IS NULL';
  const target=this.recoveryId?' AND d.id=?':'';
  const rows=await this.query(`SELECT d.id,d.claim FROM integration_deliveries d
    ${expired} AND ${unfinished}${target} ORDER BY d.next_at,d.rowid LIMIT 20`,this.recoveryId?[now,this.recoveryId]:[now]);
  if(!rows.length)return [];

  // Recheck the exact leases and holds inside one transaction. Clear only
  // claims whose own attempt was closed as uncertain, never queue a retry.
  const page=`WITH page(id,claim) AS (VALUES ${rows.map(()=>'(?,?)').join(',')})`;
  const selected=`FROM page p JOIN integration_deliveries d ON d.id=p.id AND d.claim=p.claim ${expired}`;
  const params=[this.namespace,...rows.flatMap(row=>[String(row.id),String(row.claim)]),this.namespace,now];
  const outcome=JSON.stringify({kind:'uncertain',code:'claim_expired'});
  const [,recovered]=await this.sql.batch([
   {sql:`UPDATE integration_attempts SET finished_at=?,outcome=? WHERE namespace=?
     AND id IN (${page} SELECT d.claim ${selected} AND ${unfinished})`,params:[now,outcome,...params]},
   {sql:`UPDATE integration_deliveries SET state='uncertain',claim=NULL,claim_until=NULL WHERE namespace=?
     AND id IN (${page} SELECT d.id ${selected} AND a.finished_at=? AND a.outcome=?) RETURNING id`,params:[...params,now,outcome]},
  ]);
  return recovered.map(row=>String(row.id));
 }
}
