import { lstat, readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { options as transportOptions, cookieFile, privateFile } from '@runeditrun/rer/modules/portability/cli-options';

const options = {
  origin: { type: 'string' },
  'session-file': { type: 'string' },
  resources: { type: 'string' },
  projects: { type: 'string' },
  memberships: { type: 'string' },
  review: { type: 'string' },
  yes: { type: 'boolean' },
};
const commands = ['preview', 'apply'];
const maxBytes = 4 * 1024 * 1024;
const usage = 'Usage: pnpm import:asana <preview|apply> --origin URL --session-file ABS_PATH --resources ABS_PATH --projects ABS_PATH --memberships ABS_PATH --review ABS_PATH [--yes]';

async function file(path, max, privateMode = false) {
  if (!isAbsolute(path ?? '')) throw Error(usage);
  const stat = await lstat(path);
  if (!stat.isFile() || stat.size > max || (privateMode && (stat.mode & 0o077)))
    throw Error('A file exceeds its size limit, is not a regular file, or requires mode 0600.');
  return readFile(path);
}
async function main() {
  const args = process.argv.slice(2);
  if (args[0] === '--') args.shift();
  const command = args.shift();
  const { values } = parseArgs({ args, options });
  if (!commands.includes(command) || command === 'apply' && !values.yes ||
      command === 'preview' && values.yes || !isAbsolute(values.review ?? '')) throw Error(usage);
  const session = values['session-file'];
  await file(session, 16384, true);
  const { origin } = transportOptions(['export', '--origin', values.origin, '--session-file', session, '--out', resolve('unused-asana-output')]);
  const cookie = await cookieFile(session);
  const files = await Promise.all(['resources', 'projects', 'memberships'].map(async label =>
    [label, (await file(values[label], maxBytes)).toString('base64')]));
  const review = command === 'apply' ? JSON.parse(await file(values.review, 1024 * 1024, true)) : undefined;
  const body = { ...Object.fromEntries(files), ...(review && {
    fingerprint: review.fingerprint, effectiveAt: review.effectiveAt, acknowledgeOmissions: true,
  }) };
  const response = await fetch(origin + '/api/data/import/asana/' + command, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok) {
    console.error(JSON.stringify({
      http: response.status, error: payload.error, message: payload.message,
      ...(payload.file && { file: payload.file }), ...(payload.row && { row: payload.row }),
      ...(payload.receipt && { receipt: payload.receipt }),
    }));
    process.exitCode = 1;
    return;
  }
  if (command === 'preview') {
    const handle = await privateFile(values.review);
    try { await handle.writeFile(JSON.stringify(payload) + '\n'); await handle.sync(); }
    finally { await handle.close(); }
  }
  console.log(JSON.stringify(payload));
}
main().catch(error => {
  console.error(error.message === usage ? usage : 'Asana import command failed. Check the command options, private files and server availability.');
  process.exitCode = 1;
});
