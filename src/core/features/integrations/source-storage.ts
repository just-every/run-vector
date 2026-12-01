import {triageCreationStatements} from '../triage-responsibility/repository';
import { sourceRouting } from '../triage-routing/selection';
import {assignmentStatements, finalizeEvent} from '../notifications/events';
import { erasedSourceIdentity } from './source-identity';
import { sourcePredicate,requireSourceAdmission } from './source-admission';
import { createUlid } from '../../shared/ids';
import type { WorkerBindings } from '../../app/bindings';
import { IntegrationError } from './errors';
import type { SourceInput } from './source-input';
import { sourceDeferralReturnStatements } from './source-deferral-return';
export type RegisteredSource={id:string;workspace_id:string;source_id:string;name:string;team_id:string;version:number;enabled:number;revoked_at:string|null};
export type SourceAdmission={source:RegisteredSource;keySlot:string;encrypted:string;credentialKind?:'url'|'error'};
const denied=(db:D1Database,sql:string,...values:(string|number|null)[])=>db.prepare(`SELECT CASE WHEN (${sql}) THEN 1 ELSE json('source transaction denied') END`).bind(...values);
export async function storedSourceResult(db:D1Database,source:RegisteredSource,input:SourceInput,hash:string){
 const prior=await db.prepare(`SELECT r.payload_hash,r.issue_id,r.evidence_id,i.identifier FROM vector_source_receipts r LEFT JOIN issues i ON i.id=r.issue_id WHERE r.source_id=? AND ((r.erased=0 AND r.record_id=? AND r.revision_id=?) OR (r.erased=1 AND r.record_id=? AND r.revision_id=?))`).bind(source.id,input.sourceRecordId,input.sourceRevisionId,await erasedSourceIdentity(input.sourceRecordId),await erasedSourceIdentity(input.sourceRevisionId)).first<{payload_hash:string;issue_id:string;evidence_id:string;identifier:string|null}>();
 if(!prior)return undefined;if(prior.payload_hash!==hash)throw new IntegrationError(409,'source_identity_conflict');if(!prior.identifier)throw new IntegrationError(410,'source_issue_deleted');return {identifier:prior.identifier,evidenceRevisionId:prior.evidence_id,reused:true};
}

// A cross-team routing rule grants a source the public-to-public path only.
// Keep the existing behavior for records created in their registered team.
const revisionScope = `(
  i.team_id=?1 OR NOT EXISTS(
    SELECT 1 FROM issue_activity a
    WHERE a.issue_id=i.id AND a.kind='triage.routed'
      AND a.next_value_json->>'routingSourceId'=?2 AND a.next_value_json->>'routingTeamId'<>?1
  ) OR (destination.is_private=0 AND EXISTS(
    SELECT 1 FROM teams home WHERE home.id=?1 AND home.workspace_id=destination.workspace_id AND home.is_private=0
  ))
)`;

export async function publishSource(env:WorkerBindings,admission:SourceAdmission,input:SourceInput,hash:string,effects?:(issueId:string,existing:boolean,at:string)=>Promise<D1PreparedStatement[]>){
 const db=env.DB,{source}=admission;await requireSourceAdmission(db,admission);const prior=await storedSourceResult(db,source,input,hash);if(prior){await requireSourceAdmission(db,admission);return prior;}
 const existing=await db.prepare(`SELECT r.issue_id,i.identifier,${revisionScope} AS revisionAllowed
  FROM vector_source_records r LEFT JOIN issues i ON i.id=r.issue_id LEFT JOIN teams destination ON destination.id=i.team_id
  WHERE r.source_id=?2 AND ((r.erased=0 AND r.record_id=?3) OR (r.erased=1 AND r.record_id=?4))`)
  .bind(source.team_id,source.id,input.sourceRecordId,await erasedSourceIdentity(input.sourceRecordId))
  .first<{issue_id:string;identifier:string|null;revisionAllowed:number}>();
 if(existing&&!existing.identifier)throw new IntegrationError(410,'source_issue_deleted');
 if(existing&&!existing.revisionAllowed)throw new IntegrationError(409,'source_routing_scope_changed');
 const route = existing ? null : await sourceRouting(db, source, input);
 if (!existing && !route) throw new IntegrationError(409, 'source_team_unavailable');
 const at=new Date().toISOString(),issueId=existing?.issue_id??createUlid(new Date(at)),evidenceId=createUlid(new Date(at)),activityId=createUlid(new Date(at));
 const {sql:authoritySql,values:authorityValues}=sourcePredicate(admission);
 const statements=[denied(db,authoritySql,...authorityValues),denied(db,'NOT EXISTS(SELECT 1 FROM vector_source_receipts WHERE source_id=? AND ((erased=0 AND record_id=? AND revision_id=?) OR (erased=1 AND record_id=? AND revision_id=?)))',source.id,input.sourceRecordId,input.sourceRevisionId,await erasedSourceIdentity(input.sourceRecordId),await erasedSourceIdentity(input.sourceRevisionId))];
 if(route){
  statements.push(route.fence, denied(db,'NOT EXISTS(SELECT 1 FROM vector_source_records WHERE source_id=? AND ((erased=0 AND record_id=?) OR (erased=1 AND record_id=?)))',source.id,input.sourceRecordId,await erasedSourceIdentity(input.sourceRecordId)),
   db.prepare(`INSERT INTO issue_prefix_sequences(workspace_id,identifier_prefix,last_sequence,updated_at) VALUES(?,?,1,?) ON CONFLICT(workspace_id,identifier_prefix) DO UPDATE SET last_sequence=last_sequence+1,updated_at=excluded.updated_at`).bind(source.workspace_id,route.prefix,at),
   db.prepare(`INSERT INTO issues(id,identifier,origin_prefix,sequence_number,team_id,title,description,status_id,priority,assignee_operator_id,expected_outcome,customer_impact,custom_fields_json,version,created_at,updated_at)
    SELECT ?,?||'-'||c.last_sequence,?,c.last_sequence,?,?,?,?,?,?,?,?,'{}',1,?,? FROM issue_prefix_sequences c WHERE c.workspace_id=? AND c.identifier_prefix=?`)
    .bind(issueId,route.prefix,route.prefix,route.teamId,input.title,input.description,route.statusId,route.rule?.priority??'none',route.rule?.assigneeId??null,input.expectedOutcome,input.customerImpact,at,at,source.workspace_id,route.prefix),
   db.prepare('INSERT INTO vector_source_records(source_id,record_id,issue_id,created_at) VALUES(?,?,?,?)').bind(source.id,input.sourceRecordId,issueId,at));
 }else statements.push(denied(db,`EXISTS(
   SELECT 1 FROM issues i JOIN teams destination ON destination.id=i.team_id JOIN vector_source_records r ON r.issue_id=i.id
   WHERE r.source_id=?2 AND r.record_id=?3 AND r.erased=0 AND i.id=?4 AND destination.workspace_id=?5 AND ${revisionScope}
  )`,source.team_id,source.id,input.sourceRecordId,issueId,source.workspace_id),
  ...sourceDeferralReturnStatements(db,issueId,source.name,at));
 if(effects)statements.push(...await effects(issueId,Boolean(existing),at));
 statements.push(db.prepare(`INSERT INTO evidence_revisions(id,issue_id,source_name,origin_kind,actor_operator_id,observed_at,received_at,summary,link,measurements_json,customer_reports_json,assertions_json,created_at,updated_at,source_id,source_record_id,source_revision_id) VALUES(?,?,?,'source',NULL,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(evidenceId,issueId,source.name,new Date(input.observedAt).toISOString(),at,input.summary||input.title,input.link,JSON.stringify(input.measurements),JSON.stringify(input.customerReports),JSON.stringify(input.assertions),at,at,source.source_id,input.sourceRecordId,input.sourceRevisionId),
  db.prepare(`INSERT INTO issue_activity(id,issue_id,actor_operator_id,actor_name,kind,previous_value_json,next_value_json,created_at,updated_at) VALUES(?,?,NULL,?,?,NULL,?,?,?)`).bind(activityId,issueId,source.name,existing?'issue.evidence_added':'issue.created',JSON.stringify({sourceId:source.source_id,sourceRecordId:input.sourceRecordId,sourceRevisionId:input.sourceRevisionId,evidenceRevisionId:evidenceId}),at,at),
  db.prepare('INSERT INTO vector_source_receipts(source_id,record_id,revision_id,payload_hash,issue_id,evidence_id,received_at) VALUES(?,?,?,?,?,?,?)').bind(source.id,input.sourceRecordId,input.sourceRevisionId,hash,issueId,evidenceId,at),denied(db,authoritySql,...authorityValues));
 if (route) {
  if (route.rule) {
   statements.push(db.prepare(`INSERT INTO issue_activity(id,issue_id,actor_operator_id,actor_name,kind,previous_value_json,next_value_json,created_at,updated_at)
    VALUES(?,?,NULL,?,'triage.routed',NULL,?,?,?)`).bind(
     createUlid(new Date(at)), issueId, source.name, JSON.stringify({
      ruleId: route.rule.id, ruleName: route.rule.name, routingTeamId: route.teamId, routingSourceId: source.id,
     }), at, at,
    ));
  }
  const event={id:activityId,issueId,actor:null,actorName:source.name,at};
  statements.push(...assignmentStatements(db,event,route.rule?.assigneeId??null),
   ...await triageCreationStatements(db,event,route.teamId),...finalizeEvent(db,event));
 }
 try{await db.batch(statements);}catch{await requireSourceAdmission(db,admission);const committed=await storedSourceResult(db,source,input,hash);if(committed){await requireSourceAdmission(db,admission);return committed;}await requireSourceAdmission(db,admission);const deleted=await db.prepare('SELECT 1 FROM vector_source_records r WHERE r.source_id=? AND ((r.erased=0 AND r.record_id=?) OR (r.erased=1 AND r.record_id=?)) AND NOT EXISTS(SELECT 1 FROM issues i WHERE i.id=r.issue_id)').bind(source.id,input.sourceRecordId,await erasedSourceIdentity(input.sourceRecordId)).first();if(deleted)throw new IntegrationError(410,'source_issue_deleted');throw new IntegrationError(503,'source_durability_unavailable');}
 const result=await storedSourceResult(db,source,input,hash);if(!result)throw new IntegrationError(503,'source_durability_unavailable');await requireSourceAdmission(db,admission);return {...result,reused:false};
}
