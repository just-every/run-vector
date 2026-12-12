import assert from 'node:assert/strict';
import {once} from 'node:events';
import {developmentGroups,assertDevelopmentGone,readOwnedGroup} from './owned-dev-processes.mjs';
import {waitForPortRelease} from '../../scripts/installer/teardown.mjs';
import {readCheckoutKey} from './dev-gate.mjs';

// Keep the public launch in the foreground so we can verify its exit after
// rer drains the checkout's own registered server and runtime.
export function publicDevelopment(store,root,environment,origin) {
 let child,requested=false,groups=[];
 const launchers=[];
 return {
  async start(label,command,args) {
   assert(!requested,'Stop development before starting it again');
   requested=true;
   store.addSecrets([await readCheckoutKey(root)]);
   child=store.spawn(label,command,[...args,'--foreground'],{cwd:root,env:environment});launchers.push(child);
   await store.waitForReady(label,child,async signal=>{
    try {const response=await fetch(origin+'/health',{signal});await response.body?.cancel();return {ready:response.ok};}
    catch {return {ready:false};}
   });
   assert.equal(child.exitCode,null,`${label} remains owned and serving`);
   assert.equal(child.signalCode,null,`${label} has not received a signal`);
   const response=await fetch(origin+'/health',{signal:AbortSignal.timeout(5000)});
   await response.body?.cancel();assert(response.ok,`${label} serves real health after readiness`);
   groups=await developmentGroups(child.pid);
  },
  async stop(label) {
   if(!requested)return;
   requested=false;
   try {
    if(groups.length) {
     // A group signal also interrupts the launcher's descendant reaper.
     // Ask the serving checkout to close first, while its parent is alive.
     await store.run(label,process.execPath,['node_modules/@runeditrun/rer/bin/rer.mjs','dev','--stop','--non-interactive'],{cwd:root,env:environment});
     if(child.exitCode===null&&child.signalCode===null)await once(child,'exit');
     assert.equal(child.exitCode,0,'foreground development exited cleanly');
    }
   } finally {if(child)await store.stop(child);}
   await waitForPortRelease(origin);
   await assertDevelopmentGone(groups);
   for(const launcher of launchers)assert.equal((await readOwnedGroup(launcher.pid)).length,0,'public development launcher drained');
   child=undefined;groups=[];
  },
 };
}
