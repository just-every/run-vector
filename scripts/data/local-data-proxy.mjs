import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseJsonc } from '@runeditrun/rer/jsonc';

export async function withLocalDataProxy(root, action) {
  const config = parseJsonc(await readFile(join(root, 'wrangler.jsonc'), 'utf8'));
  const fields = ['name', 'compatibility_date', 'compatibility_flags', 'd1_databases', 'r2_buckets'];
  const storage = Object.fromEntries(fields.filter(key => config[key] !== undefined).map(key => [key, config[key]]));
  const { getPlatformProxy } = createRequire(join(root, 'package.json'))('wrangler');
  const temporary = await mkdtemp(join(tmpdir(), 'vector-data-proxy-'));
  const configPath = join(temporary, 'wrangler.json');
  let proxy;
  try {
    await writeFile(configPath, JSON.stringify(storage), { mode: 0o600 });
    proxy = await getPlatformProxy({
      configPath, persist: { path: join(root, '.wrangler/state/v3') }, remoteBindings: false,
    });
    return await action(proxy.env);
  } finally {
    try { await proxy?.dispose(); }
    finally { await rm(temporary, { recursive: true, force: true }); }
  }
}
