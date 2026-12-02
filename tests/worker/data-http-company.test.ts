import { applyD1Migrations } from 'cloudflare:test';
import { expect, inject, it } from 'vitest';
import { scheduled } from '../../src/core/app/scheduled';
import { baseAuth } from '../../src/core/features/auth/base.server';
import { bootstrapWorkspace } from '../../src/core/features/bootstrap/repository';
import { applyCompanyContent } from '../../src/core/features/first-run/company';
import {
  destination, finalBody, httpExport, stageArchive, targetBindings, targetCall, targetSignIn,
} from './http-archive-fixture';
import { setupAdministration } from './administration-fixture';
import { actor, invite } from './base-auth-fixture';

it('[DATA-005] restores over HTTP into untouched company first content after daily reporting', async () => {
  const source = await setupAdministration();
  expect((await source.call('/setup/complete', 'POST', { confirmed: true })).status).toBe(200);
  const { projects: [archived] } = await source.mutate('/settings/projects', 'POST', {
    name: 'Depot opening', leadOperatorId: source.owner,
  });
  const email = 'eli@field-service.example';
  const peer = await actor(await invite(email, source.cookie));
  const records = await httpExport(source.call);
  const db = destination.ARCHIVE_TARGET_DB;
  await applyD1Migrations(db, inject('migrations'));
  await applyCompanyContent(targetBindings, {
    offers: [{ name: 'Field service rollout' }],
    about: 'Coordinate the new field service teams.',
    email: 'support@field-service.example',
  });
  await bootstrapWorkspace(db, targetBindings, undefined, true);
  await scheduled({ scheduledTime: Date.now() + 2 * 86_400_000 }, targetBindings);
  const cookie = await targetSignIn();
  expect(await (await targetCall('/api/setup', 'GET', undefined, cookie)).json())
    .toMatchObject({ owner: true, completed: true });
  const projects = async (session: string) => {
    const response = await targetCall('/api/projects', 'GET', undefined, session);
    expect(response.status).toBe(200);
    return (await response.json() as { projects: { id: string; name: string }[] }).projects;
  };
  const [starter] = await projects(cookie);
  expect(starter.name).toBe('Field service rollout');
  const starterReportDays = () => db.prepare('SELECT count(*) AS n FROM project_report_days WHERE project_id=?')
    .bind(starter.id).first<number>('n');
  expect(await starterReportDays()).toBeGreaterThan(0);

  // A changed row still refuses, even if a write did not advance its timestamp.
  await db.prepare('UPDATE projects SET name=? WHERE id=?').bind('Changed rollout', starter.id).run();
  const refused = await targetCall('/api/portability/imports', 'POST', { confirmed: true, manifest: records[0] }, cookie);
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({ error: 'restore_bootstrap_not_pristine' });
  expect(await projects(cookie)).toMatchObject([{ id: starter.id, name: 'Changed rollout' }]);
  await db.prepare('UPDATE projects SET name=? WHERE id=?').bind(starter.name, starter.id).run();

  const job = await stageArchive(records, cookie);
  const finished = await targetCall(`/api/portability/imports/${job}/finalize`, 'POST', finalBody(records), cookie);
  expect(finished.status, await finished.clone().text()).toBe(200);
  expect((await targetCall('/api/session', 'GET', undefined, cookie)).status).toBe(401);
  const historical = await targetSignIn();
  const restored = await projects(historical);
  expect(restored).toContainEqual(expect.objectContaining({ id: archived.id }));
  expect(restored.some(project => project.id === starter.id)).toBe(false);
  expect(await starterReportDays()).toBe(0);
  expect(await (await targetCall('/api/data/restore', 'GET', undefined, historical)).json())
    .toMatchObject({ status: { importId: job, phase: 'complete' } });

  // Supply the verified principal at the provider boundary. A new destination
  // identity provider still needs an explicit grant for archived team members.
  await db.prepare('UPDATE oa_auth_settings SET idp_sign_in=1 WHERE singleton=1').run();
  const auth = baseAuth(targetBindings);
  const providerRequest = new Request(targetBindings.APP_ORIGIN, {
    headers: { host: new URL(targetBindings.APP_ORIGIN).host },
  });
  const principal = { issuer: 'https://auth.field-service.example', subject: 'eli', email, emailVerified: true };
  await expect(auth.admission.admit(providerRequest, principal)).rejects
    .toMatchObject({ code: 'restored_operator_review_required' });
  expect((await targetCall('/api/data/restore/operators/' + peer, 'POST', {}, historical)).status).toBe(200);
  const admitted = await auth.admission.admit(providerRequest, principal);
  const session = await targetCall('/api/session', 'GET', undefined, admitted.cookie.split(';')[0]);
  expect(session.status).toBe(200);
  expect(await session.json()).toMatchObject({ operatorId: peer });
}, 180000);
