import {createUlid} from '../../shared/ids';
import {settingsActor} from '../settings/repository';
import {IntegrationError} from '../integrations/errors';
import {gitGuard} from '../integrations/github/rules';
import {subjectTypes,type SubjectType,type Subscription} from './schema';
type Selection={sql:string;values:(string|number|null)[]};
export function subjectSelection(type:SubjectType,id:string|undefined,workspace:string,actor:string):Selection{
 const bound=id?' AND s.id=?':'',values:(string|number|null)[]=[workspace,...(id?[id]:[])];
 if(type==='team')return {sql:'SELECT s.id,s.name FROM teams s WHERE s.workspace_id=?'+bound+' AND EXISTS(SELECT 1 FROM team_members m WHERE m.team_id=s.id AND m.operator_id=?)',values:[...values,actor]};
 if(type==='project')return {sql:'SELECT s.id,s.name FROM projects s WHERE s.workspace_id=?'+bound,values};
 if(type==='label')return {sql:"SELECT s.id,s.name FROM labels s WHERE s.workspace_id=?"+bound+" AND ((SELECT role FROM operators WHERE id=?)<>'guest' OR EXISTS(SELECT 1 FROM issue_labels l JOIN issues i ON i.id=l.issue_id WHERE l.label_id=s.id))",values:[...values,actor]};
 if(type==='initiative')return {sql:"SELECT s.id,s.name FROM initiatives s WHERE s.workspace_id=?"+bound+" AND (SELECT role FROM operators WHERE id=?)<>'guest'",values:[...values,actor]};
 if(type==='view')return {sql:'SELECT s.id,s.name FROM saved_views s WHERE s.workspace_id=?'+bound+' AND (s.owner_operator_id=? OR s.is_shared=1)',values:[...values,actor]};
 throw new IntegrationError(400,'invalid_subscription_subject');
}
export const subjectUrl=(type:SubjectType,id:string)=>type==='initiative'?'/app/initiatives/'+id:type==='project'?'/app/projects/'+id:type==='view'?'/app/views/'+id:'/app/issues?'+(type==='team'?'team':'label')+'='+id;
export async function subscriptions(db:D1Database,actor:string){
 const access=await settingsActor(db,actor);
 const subjects=[];
 for(const type of subjectTypes){const q=subjectSelection(type,undefined,access.workspace_id,actor);for(const row of (await db.prepare(q.sql+' ORDER BY s.name,s.id LIMIT 500').bind(...q.values).all<{id:string;name:string}>()).results)subjects.push({subjectType:type,subjectId:row.id,name:row.name,url:subjectUrl(type,row.id)});}
 const rows=(await db.prepare(`SELECT id,subject_type AS subjectType,subject_id AS subjectId,start_revision AS startRevision,0 AS projectMember,created_at
  FROM subject_subscriptions WHERE operator_id=?
  UNION ALL
  SELECT m.id,'project',m.project_id,m.start_revision,1,m.created_at FROM project_members m
  JOIN projects p ON p.id=m.project_id AND p.workspace_id=?
  WHERE m.operator_id=? AND NOT EXISTS(SELECT 1 FROM subject_subscriptions s
   WHERE s.operator_id=m.operator_id AND s.subject_type='project' AND s.subject_id=m.project_id)
  ORDER BY created_at,id`).bind(actor,access.workspace_id,actor).all<Subscription & {projectMember:number;created_at:string}>()).results;
 return {canManage:access.role!=='viewer',subjects,subscriptions:await Promise.all(rows.map(async row=>{
  const q=subjectSelection(row.subjectType,row.subjectId,access.workspace_id,actor),subject=await db.prepare(q.sql).bind(...q.values).first<{name:string}>();
  const {created_at: _createdAt, ...subscription} = row;
  return {...subscription,projectMember:Boolean(row.projectMember),name:subject?.name??'Unavailable subject',available:Boolean(subject),url:subject?subjectUrl(row.subjectType,row.subjectId):''};
 }))};
}
export async function subscribe(db:D1Database,actor:string,type:SubjectType,subjectId:string){
 const access=await settingsActor(db,actor),q=subjectSelection(type,subjectId,access.workspace_id,actor);
 if(!await db.prepare(q.sql).bind(...q.values).first()){
  if(type==='team'&&await db.prepare('SELECT 1 FROM teams WHERE id=? AND workspace_id=?').bind(subjectId,access.workspace_id).first())throw new IntegrationError(403,'team_membership_required');
  throw new IntegrationError(404,'subject_not_found');
 }
 const existing=await db.prepare('SELECT id FROM subject_subscriptions WHERE operator_id=? AND subject_type=? AND subject_id=?').bind(actor,type,subjectId).first<{id:string}>();
 if(existing)return {id:existing.id};
 if((await db.prepare('SELECT count(*) AS n FROM subject_subscriptions WHERE operator_id=?').bind(actor).first<number>('n'))!>=100)throw new IntegrationError(409,'subscription_limit','Manage up to 100 subject subscriptions.');
 const id=createUlid(new Date()),at=new Date().toISOString();
 await db.batch([gitGuard(db,'EXISTS('+q.sql+')',...q.values),
 db.prepare('INSERT INTO subject_subscriptions(id,operator_id,subject_type,subject_id,start_revision,created_at) SELECT ?,?,?,?,revision,? FROM subscription_clock WHERE id=1 ON CONFLICT(operator_id,subject_type,subject_id) DO NOTHING').bind(id,actor,type,subjectId,at)]);
 return (await db.prepare('SELECT id FROM subject_subscriptions WHERE operator_id=? AND subject_type=? AND subject_id=?').bind(actor,type,subjectId).first<{id:string}>())!;
}
export async function unsubscribe(db:D1Database,actor:string,id:string){
 const row=await db.prepare('SELECT id FROM subject_subscriptions WHERE id=? AND operator_id=?').bind(id,actor).first();if(!row)throw new IntegrationError(404,'subscription_not_found');
 await db.prepare('DELETE FROM subject_subscriptions WHERE id=? AND operator_id=?').bind(id,actor).run();return {removed:true};
}

/** Read only current initiative subscriptions; no notification-event replay or inferred following. */
export async function initiativeSubscriptions(db:D1Database,actor:string,workspace:string) {
 return (await db.prepare(`SELECT s.subject_id id FROM subject_subscriptions s
  JOIN initiatives n ON n.id=s.subject_id AND n.workspace_id=?
  WHERE s.operator_id=? AND s.subject_type='initiative'`).bind(workspace,actor).all<{id:string}>()).results.map(row=>row.id);
}
