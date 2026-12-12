import assert from 'node:assert/strict';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {parseEnv} from 'node:util';
import {request} from '@playwright/test';
import {freePort} from '@runeditrun/rer/adapter-settings';
import {publicDevelopment} from '../e2e/public-development.mjs';
import {readCheckoutKey} from '../e2e/dev-gate.mjs';

export async function verifyPrivateInput({root,store,env,rer}) {
 const file=join(root,'src/first-run.json');
 const input=JSON.parse(await readFile(file,'utf8'));
 const name='North circuit commissioning',about='Synthetic internal survey 57192';
 input.content={offers:[{name}],about};
 await writeFile(file,JSON.stringify(input));
 await rer(root,'Set up a fresh private project','setup','--owner-email','owner@example.test','--port',String(await freePort()));
 const settings=parseEnv(await readFile(join(root,'.dev.vars'),'utf8'));
 store.addSecrets([settings.SESSION_SECRET]);
 const assertPrivate=body=>{
  for(const marker of [name,about])assert(!body.includes(marker),'private project data must stay on the server');
 };
 const files=await readdir(join(root,'dist/client'),{recursive:true,withFileTypes:true});
 assert(files.some(entry=>entry.isFile()&&entry.name.endsWith('.js')));
 for(const entry of files)if(entry.isFile())assertPrivate(await readFile(join(entry.parentPath,entry.name)));
 const origin=settings.APP_ORIGIN;
 const development=publicDevelopment(store,root,env,origin);
 const client=await request.newContext({baseURL:origin});
 try {
  await development.start('Private input development',process.execPath,['node_modules/@runeditrun/rer/bin/rer.mjs','dev']);
  for(const path of ['/src/first-run.json','/src/first-run.json?raw','/src/first-run.json?import','/@fs/'+file+'?raw']) {
   const response=await client.get(path);
   assert([403,404].includes(response.status()));
   assertPrivate(await response.text());
  }
  const lobby=await client.get('/');
  assert.equal(lobby.status(),200);assertPrivate(await lobby.text());
  assert.equal((await client.get('/api/projects')).status(),401);
  const gate=await client.post('/__dev/key',{data:{key:await readCheckoutKey(root)}});
  assert.equal(gate.status(),204);
  const entry=await client.get('/auth/dev/enter?as=owner&returnTo=/app/projects',{maxRedirects:0});
  assert.equal(entry.status(),303);
  const session=await (await client.get('/auth/session')).json();
  assert.equal(session.kind,'dev');assert.equal(session.operator.role,'owner');
  const response=await client.get('/api/projects');assert.equal(response.status(),200);
  const {projects}=await response.json();
  assert.deepEqual(projects.map(row=>row.name),[name]);
  const project=await client.get('/api/projects/'+projects[0].id);
  assert.equal(project.status(),200);assert.equal((await project.json()).description,about);
  console.log('Private installer data retained by owner, absent from client assets, public lobby and development source requests.');
 } finally {
  try {await client.dispose();}finally {await development.stop('Stop private input development');}
 }
}
