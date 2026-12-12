import { openAccountMenu } from './ui-controls-checks.mjs';
import assert from 'node:assert/strict';
import {mkdir,writeFile,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {chromium} from '@playwright/test';
import {freePort} from '@runeditrun/rer/adapter-settings';
import {waveBProvider} from './wave-b-provider.mjs';
import {waveBWorker} from './wave-b-worker.mjs';
import {readLocalD1} from './local-d1-read.mjs';

const evidence=resolve('evidence/wave-b'),origin='http://127.0.0.1:'+await freePort();
await mkdir(evidence,{recursive:true});
const email='owner@claim-browser.test',provider=await waveBProvider(origin,email);
let worker,browser,untrusted,journeyError;const report={passed:false,widths:[],scope:'real local Vector Worker and native auth; labeled test-only management peer; no hosted installation'};
try {
  const config={SEED_SAMPLE_DATA:'false',MAIL_MODE:'local-outbox',MAIL_FROM:'signin@claim-browser.test',FIRST_OWNER_EMAIL:email,FIRST_OWNER_NAME:'Owner',WORKSPACE_NAME:'Claim proof',WORKSPACE_TIMEZONE:'UTC',DEFAULT_TEAM_NAME:'Delivery',DEFAULT_TEAM_PREFIX:'CLM',SESSION_SECRET:'test-only-session-secret-with-at-least-32-characters',SETUP_TOKEN:'test-only-hidden-setup-token-with-at-least-32-characters',RER_OWNER_CLAIM_ISSUER:provider.origin,RER_OWNER_CLAIM_APP_ORIGIN:origin,RER_OWNER_CLAIM_INSTALLATION_ID:'vector-browser',RER_OWNER_CLAIM_PUBLIC_KEYS:provider.publicKeys,RER_MANAGEMENT_ORIGIN:provider.origin,RER_INSTALLATION_ID:'vector-browser'};
  worker=await waveBWorker(origin,config,evidence);
  const rows=sql=>readLocalD1(worker.state,sql);
  assert.equal(rows('SELECT count(*) AS n FROM oa_operators')[0].n,0);
  const challenge=crypto.randomUUID(),readGrant=provider.token(true,challenge);
  const status=token=>fetch(origin+'/api/rer/owner-claim-status',{
    method:'POST',headers:token?{authorization:'Bearer '+token}:{},body:'{}',
  });
  const refused=async(token,code,error)=>{
    const response=await status(token);
    assert.equal(response.status,code);
    assert.deepEqual(await response.json(),{error});
  };
  await refused(undefined,401,'grant_required');
  await refused(provider.token(),403,'invalid_grant');
  await refused(readGrant,409,'native_owner_unavailable');
  browser=await chromium.launch({headless:true});const context=await browser.newContext(),page=await context.newPage();
  assert.equal((await page.request.get(origin+'/api/editor/config')).status(),403);
  await page.goto(provider.origin+'/install');
  // The default signed claim submits as soon as the trusted opener responds.
  // Observe the real form POST before it reaches the Worker.
  const claimUrl=origin+'/auth/owner-claim',beforePost=[];
  await context.route(claimUrl,route=>{
    if(route.request().method()==='POST')beforePost.push(rows('SELECT count(*) AS n FROM oa_operators')[0].n);
    return route.continue();
  });
  const admitted=context.waitForEvent('response',r=>r.url()===claimUrl&&r.request().method()==='POST');
  const opened=context.waitForEvent('page');await page.getByRole('button',{name:'Open claim',exact:true}).click();
  const claim=await opened;await claim.waitForURL(origin+'/setup');
  assert.equal((await admitted).status(),303);
  assert.deepEqual(beforePost,[0]);
  await context.unroute(claimUrl);
  await claim.getByRole('button',{name:'Open my workspace',exact:true}).click();await claim.waitForURL(origin+'/app');
  assert.equal((await claim.request.get(origin+'/api/session')).status(),200);
  assert.equal((await claim.request.post(origin+'/auth/owner-claim',{headers:{Origin:origin},data:{token:provider.token()}})).status(),409);
  assert.equal(rows('SELECT count(*) AS n FROM oa_operators')[0].n,1);
  const verified=await status(readGrant);
  assert.equal(verified.status,200);
  assert.equal(verified.headers.get('cache-control'),'no-store');
  const identity=await verified.json();
  assert.equal(identity.challenge,challenge);
  assert.equal(identity.email,email);
  assert.equal(identity.appOrigin,origin);
  assert.equal(identity.installationId,config.RER_OWNER_CLAIM_INSTALLATION_ID);
  assert.deepEqual(identity.owner,{id:rows('SELECT id FROM oa_operators')[0].id,role:'owner',status:'active'});
  console.log('Signed Worker status bound the challenge to the admitted owner after Open and refused a second claim.');
  const grant=await claim.request.get(origin+'/api/editor/config');assert.equal(grant.status(),200);const initialGrant=await grant.json();assert.equal(initialGrant.config.managementOrigin,provider.origin);
  for(const width of [1440,390]) {
    await claim.setViewportSize({width,height:1000});await claim.getByRole('button',{name:'Open Run Edit Run',exact:true}).click();
    await claim.waitForFunction(()=>document.querySelector('[data-rer-editor]')?.dataset.connection==='connected');
    const editor=claim.frameLocator('[data-rer-editor] iframe');
    await editor.getByRole('textbox',{name:'Draft',exact:true}).click();
    await editor.getByRole('textbox',{name:'Draft',exact:true}).fill('Unsaved local editing draft');
    if(width===1440){
      assert(await claim.evaluate(()=>{window.__leaseFrame=document.querySelector('[data-rer-editor]')?.shadowRoot?.querySelector('iframe');return !!window.__leaseFrame;}));
      await claim.waitForTimeout(Math.max(0,initialGrant.expiresAt-Date.now())+5000);
      assert(await claim.evaluate(()=>window.__leaseFrame===document.querySelector('[data-rer-editor]')?.shadowRoot?.querySelector('iframe')));
      assert.equal(await editor.getByRole('textbox',{name:'Draft',exact:true}).inputValue(),'Unsaved local editing draft');report.leaseRetainsDraft=true;
    }
    await claim.getByRole('button',{name:'Close Run Edit Run',exact:true}).click();
    await openAccountMenu(claim);
  await claim.getByRole('link',{name:'Settings',exact:true}).first().click();await claim.getByRole('heading',{name:'Settings',exact:true}).waitFor();
    await claim.getByRole('button',{name:'Open Run Edit Run',exact:true}).waitFor();
    await claim.goto(origin+'/app');report.widths.push(width);
  }
  const policy=(await claim.request.get(origin+'/app')).headers()['content-security-policy'];
  assert(policy.includes("frame-ancestors 'self' "+provider.origin));assert(policy.includes("frame-src 'self' "+provider.origin));
  const framed=await context.newPage();await framed.goto(provider.origin+'/embed');
  await framed.frameLocator('iframe').getByRole('heading',{level:1}).waitFor();
  assert.equal(framed.frames()[1].url(),origin+'/app');await framed.close();
  // The installed Lobby has its own deny-all policy, even for the management peer.
  const lobby=await claim.request.get(origin+'/');assert.equal(lobby.status(),200);
  assert(lobby.headers()['content-security-policy'].includes("frame-ancestors 'none'"));
  untrusted=await waveBProvider(origin,email);
  for(const probe of [untrusted.origin+'/embed',provider.origin+'/embed-lobby']) {
    const denied=await context.newPage();
    const blocked=denied.waitForEvent('framenavigated',{predicate:frame=>frame.parentFrame()!==null&&frame.url()!=='about:blank'});
    await denied.goto(probe);const blockedFrame=await blocked;
    assert(!blockedFrame.url().startsWith(origin+'/'));await denied.close();
  }
  report.framingAllowed=true;report.untrustedFramingDenied=true;report.lobbyFramingDenied=true;
  await openAccountMenu(claim);
  await claim.getByRole('button',{name:'Sign out',exact:true}).first().click();
  await claim.waitForURL(origin+'/signin');assert.equal(await claim.locator('[data-rer-editor]').count(),0);
  assert.equal((await claim.request.get(origin+'/api/editor/config')).status(),403);
  assert.equal((await claim.request.get(origin+'/does-not-exist')).status(),404);
  report.passed=true;report.nativeOwnerCount=1;report.secondClaim=409;report.anonymousConfig=403;
} catch(error) {journeyError=error;throw error;} finally {
  const cleanup=await Promise.allSettled([browser?.close(),worker?.stop(),provider.close(),untrusted?.close()]);
  report.processGroupGone=cleanup[1].status==='fulfilled';
  report.passed=report.passed&&cleanup.every(result=>result.status==='fulfilled');
  await rm(join(evidence,'private-wrangler-logs'),{recursive:true,force:true});
  await writeFile(join(evidence,'report.json'),JSON.stringify(report,null,2)+'\n');
  if(!journeyError&&cleanup.some(result=>result.status==='rejected'))
    throw new AggregateError(cleanup.filter(result=>result.status==='rejected').map(result=>result.reason),'Wave B cleanup failed');
}
console.log('Wave B: signed owner claim, second refusal, editor and CSP at 1440/390 passed.');
