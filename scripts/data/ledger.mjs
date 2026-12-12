import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJsonc } from '@runeditrun/rer/jsonc';
import { withLocalDataProxy } from './local-data-proxy.mjs';
// Which runner migrates this installation's database. Platform's runner records each file it applies in rer_migrations,
// a ledger Wrangler cannot read: such a database is Platform's alone to migrate and must already hold every file here.
// Reported over IPC: {platform}, or {refused} with a symbolic code naming a migration file of this checkout.
const root=process.cwd(),config=parseJsonc(await readFile(join(root,'wrangler.jsonc'),'utf8'));
const directory=join(root,config.d1_databases.find(database=>database.binding==='DB').migrations_dir);
const reply=await withLocalDataProxy(root,async ({DB})=>{
 const ledgers=(await DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('rer_migrations','d1_migrations','_rer_deploy_migrations')").all()).results.map(row=>row.name);
 if(!ledgers.includes('rer_migrations'))return {platform:false};
 if(ledgers.length>1)return {refused:'migration_ledger:multiple:rer_migrations'};
 // A file Platform applied in part is recorded as name#start-end until it completes.
 const applied=new Set((await DB.prepare("SELECT sha256 FROM rer_migrations WHERE instr(name,'#')=0").all()).results.map(row=>row.sha256));
 const files=(await readdir(directory)).filter(name=>name.endsWith('.sql')).sort();
 const hashes=await Promise.all(files.map(async name=>createHash('sha256').update(await readFile(join(directory,name))).digest('hex')));
 const pending=files.filter((name,index)=>!applied.has(hashes[index]));
 return pending.length?{refused:'migration_ledger:unapplied:'+pending[0]}:{platform:true};
});
await new Promise(resolve=>process.send(reply,resolve));
process.disconnect();
