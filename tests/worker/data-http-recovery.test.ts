import { reset, runInDurableObject, evictDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import type { Part } from '@runeditrun/rer/modules/portability';
import { scheduled } from '../../src/core/app/scheduled';
import type { WorkerBindings } from '../../src/core/app/bindings';
import { expectAuditArchiveHistory } from './audit-archive';
import { destination, freshTarget, httpExport, stageArchive, finalHash, finalBody, targetBindings, targetCall, targetSignIn, type ArchiveRecords } from './http-archive-fixture';
import { interruptAt } from './http-archive-interrupt';
import { populatedHttpSource } from './http-archive-source';

async function checkInterruptedRestore() {
 const f=await populatedHttpSource(),records:ArchiveRecords=await httpExport(f.call),cookie=await freshTarget();
 const team=await destination.ARCHIVE_TARGET_DB.prepare('SELECT id FROM teams LIMIT 1').first<string>('id');
 const create=()=>targetCall('/api/portability/imports','POST',{confirmed:true,manifest:records[0]},cookie);
 // A reset after the destination reservation, before Base records a job.
 const {reset}=await interruptAt(/^INSERT INTO rer_portability_jobs/,'reset');
 const cut=create();await reset();expect((await cut).status).toBe(500);
 const created=await create();expect(created.status,await created.clone().text()).toBe(201);
 const {id}=await created.json() as {id:string};
 // One transient D1 failure in validation before the first part is stored.
 const parts=records.filter((row):row is Part=>row.kind==='part');
 await interruptAt(/sqlite_master/,'error');
 expect((await targetCall('/api/portability/imports/'+id+'/parts/0','PUT',parts[0],cookie)).status).toBe(500);
 for(const part of parts)expect((await targetCall('/api/portability/imports/'+id+'/parts/'+part.index,'PUT',part,cookie)).status).toBe(200);
 expect((await targetCall('/api/issues','POST',{title:'Write during restore',teamId:team},cookie)).status).toBe(409);
 expect((await targetCall('/api/portability/imports/'+id+'/abort','POST',{},cookie)).status).toBe(200);
 expect((await targetCall('/api/issues','POST',{title:'Write after abort',teamId:team},cookie)).status).toBe(201);
}

async function checkLostCreateReply() {
 const f=await populatedHttpSource(),records:ArchiveRecords=await httpExport(f.call),cookie=await freshTarget();
 const team=await destination.ARCHIVE_TARGET_DB.prepare('SELECT id FROM teams LIMIT 1').first<string>('id');
 const create=(session=cookie)=>targetCall('/api/portability/imports','POST',{confirmed:true,manifest:records[0]},session);
 const bound=()=>destination.ARCHIVE_TARGET_DB.prepare('SELECT import_id FROM vector_http_restore').first<string>('import_id');
 // A coordinator reset right after the job and its reservation binding commit.
 const {reset}=await interruptAt(/^INSERT INTO rer_portability_jobs/,'reset',true);
 const cut=create();await reset();expect((await cut).status).toBe(500);
 const first=await bound();expect(first).toMatch(/^[0-9a-f-]{36}$/);
 const again=await create();expect(again.status,await again.clone().text()).toBe(200);
 expect(await again.json()).toEqual({id:first});
 // Abort releases the reservation; then a transient error after the commit,
 // which Base reports as import_running, is answered the same way.
 expect((await targetCall('/api/portability/imports/'+first+'/abort','POST',{},cookie)).status).toBe(200);
 await interruptAt(/^INSERT INTO rer_portability_jobs/,'error',true);
 // Base names the running job and when it may be aborted; it is this session's own reservation.
 const lost=await create();expect(lost.status).toBe(409);const running=await lost.json();
 const second=await bound();expect(second).not.toBe(first);
 expect(running).toEqual({error:'import_running',jobId:second,abortableAt:expect.stringMatching(/^\d{4}-\d\d-\d\dT/)});
 const repeated=await create();expect(repeated.status).toBe(200);expect(await repeated.json()).toEqual({id:second});
 // A different manifest, or another session of the same owner, is still refused.
 const changed=await targetCall('/api/portability/imports','POST',{confirmed:true,manifest:{...records[0],exportedAt:'2000-01-01T00:00:00.000Z'}},cookie);
 expect(changed.status).toBe(409);
 const other=await targetSignIn();
 const refused=await create(other);expect(refused.status).toBe(409);expect(await bound()).toBe(second);
 expect((await targetCall('/api/portability/imports/'+second+'/abort','POST',{},cookie)).status).toBe(200);
 expect((await targetCall('/api/issues','POST',{title:'Write after abort',teamId:team},cookie)).status).toBe(201);
}

async function checkConcurrentFinalize() {
 const f=await populatedHttpSource(),records=await httpExport(f.call),cookie=await freshTarget(),job=await stageArchive(records,cookie);
 const stub=destination.ARCHIVE_TARGET_COORDINATOR.get(destination.ARCHIVE_TARGET_COORDINATOR.idFromName('installation'));
 let reached!:()=>void,release!:()=>void;
 const entered=new Promise<void>(resolve=>{reached=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 let oldEnv!:WorkerBindings,ackLost=false;
 let inspected!:()=>void,resumeSchedule!:()=>void;
 const inspectedHold=new Promise<void>(resolve=>{inspected=resolve;}),scheduleGate=new Promise<void>(resolve=>{resumeSchedule=resolve;});
 // Delay a real D1 read acknowledgement at the network edge: the Cron sees its
 // pre-restore false result only after publication. Its candidate SQL must then
 // observe the durable hold, preserving historical removals and deferrals.
 const scheduleDb=new Proxy(targetBindings.DB,{get(target,key){
  if(key==='prepare')return(sql:string)=>{
   const statement=target.prepare(sql);
   if(sql==='SELECT id FROM vector_restore_status WHERE effects_held=1')return new Proxy(statement,{get(s,k){if(k==='first')return async()=>{const result=await s.first();inspected();await scheduleGate;return result;};const value=Reflect.get(s,k,s);return typeof value==='function'?value.bind(s):value;}});
   return statement;
  };const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
 }});
 const sweeping=scheduled({scheduledTime:Date.now()},{...targetBindings,DB:scheduleDb});await inspectedHold;
 await runInDurableObject(stub,async instance=>{
  const object=instance as unknown as {env:WorkerBindings};oldEnv=object.env;
  const files=new Proxy(oldEnv.FILES,{get(target,key){if(key==='put')return async(...args:Parameters<R2Bucket['put']>)=>{const result=await target.put(...args);reached();await gate;return result;};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
  const db=new Proxy(oldEnv.DB,{get(target,key){if(key==='batch')return async(statements:D1PreparedStatement[])=>{const result=await target.batch(statements);if(!ackLost&&await target.prepare("SELECT 1 FROM rer_portability_jobs WHERE id=? AND phase='complete'").bind(job).first()){ackLost=true;throw Error('Synthetic lost commit acknowledgement');}return result;};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
  object.env={...oldEnv,FILES:files,DB:db};
 });
 // Read the reply in the originating runner context before the R2 gate wakes
 // the assertion continuation in the coordinator context. Pass only plain data.
 const finishing=targetCall('/api/portability/imports/'+job+'/finalize','POST',finalBody(records),cookie).then(async response=>({status:response.status,body:await response.text()}));
 try {
  await Promise.race([runInDurableObject(stub,async()=>{await entered;return true;}),finishing.then(async result=>{throw Error('Finalize returned before object publication: '+result.status);})]);
  expect((await targetCall('/api/portability/imports/'+job+'/abort','POST',{},cookie)).status).toBe(409);
  expect((await targetCall('/api/portability/imports/'+job+'/finalize','POST',finalBody(records),cookie)).status).toBe(409);
  release();const done=await finishing;expect(done.status,done.body).toBe(200);expect(ackLost).toBe(true);
 } finally { release();resumeSchedule();await Promise.allSettled([finishing,sweeping]); }
 await runInDurableObject(stub,async instance=>{(instance as unknown as {env:WorkerBindings}).env=oldEnv;});
 await evictDurableObject(stub);
 expect((await targetCall('/api/session','GET',undefined,cookie)).status).toBe(401);
 const fresh=await targetSignIn();
 const status=await targetCall('/api/data/restore','GET',undefined,fresh);expect(status.status).toBe(200);expect((await status.json() as {status:unknown}).status).toMatchObject({importId:job,phase:'complete',contentHash:finalHash(records)});
 expect(new Uint8Array(await (await destination.ARCHIVE_TARGET_FILES.get('http-archive-file'))!.arrayBuffer())).toEqual(new Uint8Array([0,1,2,255]));
 const again=await httpExport((path,method,body)=>targetCall('/api'+path,method,body,fresh));expectAuditArchiveHistory(records,again);
}

it("[DATA-001 DATA-005 BASE-DATA-001] HTTP restores recover after interruption, lost replies or a competing finalize", { timeout: 540_000 }, async () => {
  for (const scenario of [
    checkInterruptedRestore,
    checkLostCreateReply,
    checkConcurrentFinalize,
  ]) {
    await reset();
    await scenario();
  }
});
