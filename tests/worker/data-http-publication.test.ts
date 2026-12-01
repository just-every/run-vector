import { reset, runInDurableObject, evictDurableObject } from 'cloudflare:test';
import { expect, it } from 'vitest';
import type { WorkerBindings } from '../../src/core/app/bindings';
import { expectAuditRowsHistory, readAuditRows } from './audit-archive';
import { destination, freshTarget, httpExport, stageArchive, finalHash, finalBody, targetCall, targetSignIn, targetSnapshot } from './http-archive-fixture';
import { populatedHttpSource } from './http-archive-source';

async function checkFailedPublication() {
 const f=await populatedHttpSource(),records=await httpExport(f.call),cookie=await freshTarget(),original=await targetSnapshot();
 const originalAudit=await readAuditRows(destination.ARCHIVE_TARGET_DB);
 const expectUnchangedTarget=async(expectedActions:string[])=>{
  // Keep every classified work/authentication table comparison; audit growth is
  // checked separately against the exact admitted import attempts.
  expect((await targetSnapshot()).filter(row=>row.table!=='audit_records')).toEqual(original.filter(row=>row.table!=='audit_records'));
  expectAuditRowsHistory(originalAudit,await readAuditRows(destination.ARCHIVE_TARGET_DB),expectedActions);
 };
 const stub=destination.ARCHIVE_TARGET_COORDINATOR.get(destination.ARCHIVE_TARGET_COORDINATOR.idFromName('installation'));
 let oldEnv!:WorkerBindings;
 const installFailure=async(cleanupFails:boolean)=>runInDurableObject(stub,async instance=>{
  const object=instance as unknown as {env:WorkerBindings};oldEnv=object.env;
  object.env={...oldEnv,FILES:new Proxy(oldEnv.FILES,{get(target,key){
   if(key==='put')return async(...args:Parameters<R2Bucket['put']>)=>{await target.put(...args);throw Error('Synthetic R2 publication failure');};
   if(key==='delete'&&cleanupFails)return async()=>{throw Error('Synthetic R2 settlement unavailable');};
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }})};
 });
 const first=await stageArchive(records,cookie);await installFailure(false);
 const failed=await targetCall('/api/portability/imports/'+first+'/finalize','POST',finalBody(records),cookie);expect(failed.status).toBe(500);
 await runInDurableObject(stub,async instance=>{(instance as unknown as {env:WorkerBindings}).env=oldEnv;});
 await expectUnchangedTarget(['archive.import.started']);expect((await destination.ARCHIVE_TARGET_FILES.list()).objects).toEqual([]);
 expect((await targetCall('/api/portability/imports/'+first+'/abort','POST',{},cookie)).status).toBe(200);
 expect((await targetCall('/api/session','GET',undefined,cookie)).status).toBe(200);
 const second=await stageArchive(records,cookie);await installFailure(true);
 const uncertain=await targetCall('/api/portability/imports/'+second+'/finalize','POST',finalBody(records),cookie);expect(uncertain.status).toBe(409);
 expect(await uncertain.json()).toEqual({error:'restore_settlement_pending'});
 await runInDurableObject(stub,async instance=>{(instance as unknown as {env:WorkerBindings}).env=oldEnv;});
 await evictDurableObject(stub);
 expect((await targetCall('/api/portability/imports/'+second+'/abort','POST',{},cookie)).status).toBe(409);
 expect((await targetCall('/api/portability/imports/'+second+'/finalize','POST',finalBody(records),cookie)).status).toBe(409);
 const status=await targetCall('/api/portability/imports/'+second,'GET',undefined,cookie);expect(status.status).toBe(200);expect((await status.json() as {phase:string}).phase).toBe('applying');
 await expectUnchangedTarget(['archive.import.started','archive.import.started']);expect((await targetCall('/api/session','GET',undefined,cookie)).status).toBe(200);
 expect((await destination.ARCHIVE_TARGET_DB.prepare('SELECT count(*) AS n FROM issues').first())?.n).toBe(0);
 expect((await destination.ARCHIVE_TARGET_DB.prepare('SELECT count(*) AS n FROM rer_portability_owned WHERE job=?').bind(second).first())?.n).toBe(1);
}

async function checkRevokedPublication() {
 const f=await populatedHttpSource(),records=await httpExport(f.call),cookie=await freshTarget(),job=await stageArchive(records,cookie);
 const stub=destination.ARCHIVE_TARGET_COORDINATOR.get(destination.ARCHIVE_TARGET_COORDINATOR.idFromName('installation'));
 let expected!:Awaited<ReturnType<typeof targetSnapshot>>,oldEnv!:WorkerBindings;
 await runInDurableObject(stub,async instance=>{
  const object=instance as unknown as {env:WorkerBindings};oldEnv=object.env;
  object.env={...oldEnv,FILES:new Proxy(oldEnv.FILES,{get(target,key){
   if(key==='put')return async(...args:Parameters<R2Bucket['put']>)=>{
    const result=await target.put(...args);
    // This is the separately authorized native signout racing the final commit.
    expect((await targetCall('/auth/signout','POST',{},cookie)).status).toBe(204);
    expected=await targetSnapshot();return result;
   };const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }})};
 });
 const denied=await targetCall('/api/portability/imports/'+job+'/finalize','POST',finalBody(records),cookie);expect(denied.status).toBe(500);
 await runInDurableObject(stub,async instance=>{(instance as unknown as {env:WorkerBindings}).env=oldEnv;});
 expect(await targetSnapshot()).toEqual(expected);expect((await destination.ARCHIVE_TARGET_FILES.list()).objects).toEqual([]);
 expect((await destination.ARCHIVE_TARGET_DB.prepare('SELECT count(*) AS n FROM rer_portability_owned').first())?.n).toBe(0);
 expect((await targetCall('/api/session','GET',undefined,cookie)).status).toBe(401);
 expect((await targetCall('/api/portability/imports/'+job+'/finalize','POST',finalBody(records),cookie)).status).toBe(401);
 const fresh=await targetSignIn();
 expect((await targetCall('/api/portability/imports/'+job+'/finalize','POST',finalBody(records),fresh)).status).toBe(409);
 expect((await targetCall('/api/portability/imports/'+job+'/abort','POST',{},fresh)).status).toBe(200);
 expect((await targetCall('/api/session','GET',undefined,fresh)).status).toBe(200);
}

it("[DATA-001 DATA-005 BASE-DATA-001] failed or revoked HTTP restore publication settles only owned objects", { timeout: 360_000 }, async () => {
  for (const scenario of [
    checkFailedPublication,
    checkRevokedPublication,
  ]) {
    await reset();
    await scenario();
  }
});
