import {parseAddress} from '../../vendor/base/mail/src/core/validation.mjs';
import {validateRerConfig} from '../../vendor/base/mail/src/adapters/rer/contract.mjs';
import {validatePublicConfiguration,validateSuppliedSecrets} from '../deployment/input-validation.mjs';
import declaration from '../../deploy.json' with {type:'json'};
import { prepareSettings } from '@runeditrun/rer/adapter-settings';
import { writePrivateFile, privateDirectory } from '@runeditrun/rer/private-files';
import { publicNames } from './definition.mjs';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
export const hostingDeclaration = '.rer/deploy/declaration.json';
export const hostingSecrets = './.rer/deploy/secrets.env';
// The providers the Worker sends with (src/core/platform/mail.ts); none turns outbound mail off.
const mailProviders = ['sendgrid', 'resend', 'rer', 'none'];
// The mail provider and relay URL this deploy writes. Left out, MAIL_PROVIDER keeps the provider this checkout last
// deployed with; switching between two sending providers is refused because the Worker keeps the first one's key.
async function mailChoice(context, env) {
 const refuse = words => { context.store.report(`${words} See DEPLOY.md.`); return context.fail('deploy'); };
 const last = await readFile(join(context.root, hostingDeclaration), 'utf8').then(text => JSON.parse(text).vars ?? {}, error => { if (error.code === 'ENOENT') return {}; throw error; });
 const lastSending = last.MAIL_PROVIDER !== 'none' && mailProviders.includes(last.MAIL_PROVIDER) ? last.MAIL_PROVIDER : undefined;
 const provider = env.MAIL_PROVIDER || lastSending || declaration.vars.MAIL_PROVIDER;
 if (!mailProviders.includes(provider)) throw refuse(`MAIL_PROVIDER must be one of ${mailProviders.join(', ')}.`);
 if (lastSending && provider !== 'none' && provider !== lastSending) throw refuse(`This installation sends mail with ${lastSending}; a deploy cannot switch it to ${provider}, because the Worker keeps the ${lastSending} key.`);
 const relayUrl = env.MAIL_RELAY_URL || (provider === 'rer' && last.MAIL_PROVIDER === 'rer' ? last.MAIL_RELAY_URL : '');
 if (provider !== 'rer' && env.MAIL_RELAY_URL) throw refuse(`MAIL_RELAY_URL is Run Edit Run's relay; supply MAIL_PROVIDER=rer with it (this deploy would use ${provider}).`);
 if (provider === 'rer') try { validateRerConfig({relayUrl}); } catch { throw refuse('MAIL_PROVIDER=rer needs the HTTPS MAIL_RELAY_URL that mail.sender gives.'); }
 return { provider, relayUrl: provider === 'rer' ? relayUrl : '' };
}
export async function prepareHosting(context, env) {
 const { provider, relayUrl } = await mailChoice(context, env);
 const mailOff = provider === 'none';
 const names = mailOff ? publicNames.filter(key => key !== 'MAIL_FROM') : publicNames;
 const missing=names.filter(key=>typeof env[key]!=='string'||!env[key].trim());
 if (missing.length) {context.store.report(`Missing ${missing.join(', ')}. See DEPLOY.md.`);throw context.fail('deploy');}
 validatePublicConfiguration(env, names);
 const mailKey = mailOff ? undefined : env.MAIL_API_KEY ?? env.SENDGRID_API_KEY;
 validateSuppliedSecrets({SESSION_SECRET:env.SESSION_SECRET,MAIL_API_KEY:mailKey});
 const secretContext={...context};
 await prepareSettings(secretContext,{secrets:{file:hostingSecrets,generate:env.SESSION_SECRET?[]:['SESSION_SECRET'],values:{SENDGRID_API_KEY:mailKey,SESSION_SECRET:env.SESSION_SECRET}}});
 await privateDirectory(context.root,['.rer','deploy']);
 const vars = { ...declaration.vars, ...Object.fromEntries(names.map(name => [name, env[name]])),
  // Every deploy rewrites the provider as a public var, so a later deploy can turn mail on.
  MAIL_PROVIDER: provider, MAIL_RELAY_URL: relayUrl,
  ...(mailOff ? {} : { MAIL_FROM: parseAddress(env.MAIL_FROM).email }),
 };
 await writePrivateFile(join(context.root,hostingDeclaration),JSON.stringify({...declaration,vars},null,2)+'\n');
 context.store.report?.(`Owner secrets are kept in ${hostingSecrets}; preserve this file and .rer/deploy state.`);
 return secretContext.vars;
}
// Vector owns validation and secret custody; the package owns deployment and health.
export const deploy = Object.assign(async context => {
 const { ownerDeploy } = await import('@runeditrun/rer/deploy');
 const { adapter: local } = await import('./local.mjs');
 // Keep Base in charge of claiming the token it uploads and retiring it.
 if (!context.options.dryRun) {
  const prepared = await prepareHosting({ ...context, fail: () => Error('Deployment inputs missing') }, process.env);
  context.store.addSecrets(Object.values(prepared));
 }
 // The pinned CLI overlays public mail inputs from process.env during its
 // preflight, so normalizing only declaration.vars does not reach that check.
 const sender = process.env.MAIL_FROM;
 try {
  if (sender && process.env.MAIL_PROVIDER !== 'none') process.env.MAIL_FROM = parseAddress(sender).email;
  return await ownerDeploy(context.options.dryRun ? 'deploy.json' : hostingDeclaration, local)({
   ...context, options: { ...context.options, ...(context.options.dryRun ? {} : { envFile: hostingSecrets }) },
  });
 } finally {
  if (sender === undefined) delete process.env.MAIL_FROM;
  else process.env.MAIL_FROM = sender;
 }
}, { declaration: 'deploy.json', managesHostedOwner: true });
