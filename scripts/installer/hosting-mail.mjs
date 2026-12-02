import {validateRerConfig} from '../../vendor/base/mail/src/adapters/rer/contract.mjs';
import { readSettings } from '@runeditrun/rer/adapter-settings';
import { writePrivateFile } from '@runeditrun/rer/private-files';
import declaration from '../../deploy.json' with {type:'json'};
import { join } from 'node:path';

// The providers the Worker sends with (src/core/platform/mail.ts); none turns outbound mail off.
const mailProviders = ['sendgrid', 'resend', 'rer', 'none'];
const sending = provider => provider !== 'none' && mailProviders.includes(provider);
// Which provider the mail key in the secrets file belongs to, and the relay URL it sends to. The secrets file never
// drops a stored key and the Worker keeps the MAIL_API_KEY it holds, so the key, not the last attempt, fixes the provider.
export const mailKeyRecord = '.rer/deploy/mail-provider.json';

async function read(root, file, format) {
 try { return (await readSettings(root, { file, format })).values; }
 catch { throw Error(`Restore or delete ${file}.`); }
}

// The mail inputs a person gives; with none of them and no held key, mail is rer's to decide.
const mailInputs = ['MAIL_PROVIDER', 'MAIL_FROM', 'MAIL_RELAY_URL', 'MAIL_API_KEY', 'SENDGRID_API_KEY'];

// The mail provider and relay URL this deploy writes, refused before anything is written when the checkout's mail key
// belongs to another provider (none included, as rer itself refuses mail off with a key bound). `{ provider: undefined }`
// when nothing was chosen: from a computer connected to a Run Edit Run Business rer asks it for its relay sender,
// otherwise rer deploys with mail off (MAIL_PROVIDER=none, sign in with rer signin).
export async function mailChoice(context, env, { secrets, hostingDeclaration }) {
 const refuse = words => { context.store.report(`${words} See DEPLOY.md.`); return context.fail('deploy'); };
 let key;
 try {
  const held = Boolean((await read(context.root, secrets, 'dotenv')).SENDGRID_API_KEY);
  if (held) {
   const record = await read(context.root, mailKeyRecord, 'json');
   // Vector 0.5.0 kept no record: its owner path wrote only sendgrid, unless its declaration was edited to rer.
   const legacy = sending(record.provider) ? {} : (await read(context.root, hostingDeclaration, 'json')).vars ?? {};
   key = sending(record.provider) ? { provider: record.provider, relayUrl: record.relayUrl }
    : { provider: sending(legacy.MAIL_PROVIDER) ? legacy.MAIL_PROVIDER : 'sendgrid', relayUrl: legacy.MAIL_RELAY_URL };
  }
 } catch (error) { throw refuse(`${error.message} It holds this installation's mail setting.`); }
 if (!key && !mailInputs.some(name => env[name]?.trim())) return { provider: undefined, relayUrl: '' };
 const provider = env.MAIL_PROVIDER || key?.provider || declaration.vars.MAIL_PROVIDER;
 if (!mailProviders.includes(provider)) throw refuse(`MAIL_PROVIDER must be one of ${mailProviders.join(', ')}.`);
 if (key && provider !== key.provider) throw refuse(`This checkout holds the ${key.provider} mail key in ${secrets}, and the Worker keeps it, so a deploy cannot use ${provider}. To change provider, follow "Changing mail provider".`);
 if (provider !== 'rer' && env.MAIL_RELAY_URL) throw refuse(`MAIL_RELAY_URL is Run Edit Run's relay; supply MAIL_PROVIDER=rer with it (this deploy would use ${provider}).`);
 const relayUrl = provider === 'rer' ? env.MAIL_RELAY_URL || key?.relayUrl || '' : '';
 if (provider === 'rer') try { validateRerConfig({relayUrl}); } catch { throw refuse('MAIL_PROVIDER=rer needs the HTTPS MAIL_RELAY_URL that mail.sender gives.'); }
 return { provider, relayUrl };
}

// Called once the secrets file holds the mail key this deploy uses.
export async function recordMailKey(root, { provider, relayUrl }) {
 await writePrivateFile(join(root, mailKeyRecord), JSON.stringify({ provider, relayUrl }, null, 1) + '\n');
}
