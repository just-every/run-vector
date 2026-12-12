import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {getPlatformProxy} from 'wrangler';
import {createState} from '@runeditrun/rer/state';
import {loadInstallerSeed} from '@runeditrun/rer/setup-manifest';
import {commandEnvironment} from '../../scripts/installer-env.mjs';
import {createSeed} from '../../scripts/installer/seed.mjs';
import {compareRetainedArchive} from './retained-archive.mjs';
import {verifyPrivateInput} from './private-input.mjs';

const work=await mkdtemp(join(tmpdir(),'vector-upgrade-'));
const previous=join(work,'previous'),current=join(work,'current');
const env=commandEnvironment({CI:'true',RER_LOCAL_OPERATION:undefined,RER_SERVER_JOURNEY:'1',
 GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'});
const controller=new AbortController();
const stop=()=>controller.abort();
process.once('SIGTERM',stop);process.once('SIGINT',stop);
let store;
try {
 store=await createState(work,await loadInstallerSeed(process.cwd(),createSeed()));
 store.setCommandSignal(controller.signal);
 const run=(cwd,label,command,...args)=>store.run(label,command,args,{cwd,env});
 const rer=(cwd,label,...args)=>run(cwd,label,'pnpm','exec','rer',...args,'--non-interactive');
 // Build the source from the released tag and the public synthetic archive.
 // Verify the immutable commit before running any code in the old checkout.
 await run(work,'Fetch Vector v0.5.2','git','clone','--depth=1','--no-recurse-submodules','--branch','v0.5.2','https://github.com/just-every/run-vector.git',previous);
 assert.equal(execFileSync('git',['rev-parse','HEAD'],{cwd:previous,env,encoding:'utf8'}).trim(),'c62d0f4c09a437d24ac325338d57b217a3fad6ca');
 await run(work,'Clone current Vector','git','clone','--no-hardlinks','--no-recurse-submodules',process.cwd(),current);
 for(const dir of [previous,current])await run(dir,'Install frozen dependencies','pnpm','install','--frozen-lockfile');
 const prefix=join(previous,'tests/fixtures/archives/listed-version');
 const input=join(work,'listed.rer'),archive=join(work,'published.rer');
 const manifest=JSON.parse(await readFile(prefix+'.manifest.json','utf8'));
 await writeFile(input,Buffer.concat([Buffer.from(JSON.stringify(manifest)+'\n'),await readFile(prefix+'.records.ndjson')]),{mode:0o600});
 await rer(previous,'Restore on v0.5.2','import','--target','local','--input',input,'--yes');
 await rer(previous,'Export on v0.5.2','export','--target','local','--output',archive);
 await rer(current,'Upgrade published archive','import','--target','local','--input',archive,'--yes');
 const proxy=await getPlatformProxy({configPath:join(current,'wrangler.jsonc'),persist:{path:join(current,'.wrangler/state/v3')},remoteBindings:false});
 try {
  await compareRetainedArchive(archive,proxy.env,{auditActions:['archive.import.completed','archive.import.completed'],stagedImport:true});
  const {results}=await proxy.env.DB.prepare('SELECT name FROM d1_migrations ORDER BY name').all();
  const release=JSON.parse(await readFile(join(current,'RELEASE.json'),'utf8'));
  const names=results.map(row=>row.name);
  for(const migration of release.migrations)assert(names.includes(migration.id));
  assert.equal((await proxy.env.DB.prepare('SELECT count(*) AS n FROM issue_files').first()).n,1);
  console.log('v0.5.2 rows, attachment digest, foreign keys, upgrade audit and migration ledger passed.');
 } finally {await proxy.dispose();}
 await rer(current,'Reset upgraded installation','reset','--yes');
 await verifyPrivateInput({root:current,store,env,rer});
} finally {
 stop();
 try {await store?.closeCommands();}
 finally {await rm(work,{recursive:true,force:true});}
}
