import { env } from 'cloudflare:workers';
import { applyD1Migrations } from 'cloudflare:test';
import { expect, inject, it } from 'vitest';
import { withFirstRun } from '@runeditrun/rer/modules/first-run';
import { createServerApp } from '../../src/core/app/server';
import { starter } from '../../src/core/features/first-run/company';
import { bindings, request, signIn } from './base-auth-fixture';

it('opens one planned project after native owner review and keeps owner changes on later first-run checks', async () => {
  await applyD1Migrations(env.DB, inject('migrations'));
  const open = () => withFirstRun({ fetch: createServerApp().fetch }, { starter });
  const health = new Request(bindings.APP_ORIGIN + '/health');
  const initialized = open();
  expect((await initialized.fetch(health, bindings, undefined)).status).toBe(200);
  expect((await request('/api/projects')).status).toBe(401);
  expect(await (await request('/')).text()).not.toContain('Delivery planning');

  const owner = await signIn();
  expect(await (await request('/api/setup', 'GET', undefined, owner)).json()).toMatchObject({ owner: true, completed: false });
  expect(await (await request('/api/setup/complete', 'POST', { confirmed: true }, owner)).json())
    .toEqual({ completed: true, openProjects: true });
  const list = async () => (await (await request('/api/projects', 'GET', undefined, owner)).json() as {
    projects: Array<{ id: string; name: string; lifecycle: string }>;
  }).projects;
  const [project] = await list();
  expect(await list()).toEqual([expect.objectContaining({ name: 'Delivery planning', lifecycle: 'planned' })]);
  const path = '/api/settings/projects/' + project.id;
  expect((await request(path, 'PATCH', { name: 'Owner plan' }, owner)).status).toBe(200);
  expect((await open().fetch(health, bindings, undefined)).status).toBe(200);
  expect(await list()).toEqual([expect.objectContaining({ id: project.id, name: 'Owner plan' })]);

  expect((await request(path, 'DELETE', undefined, owner)).status).toBe(200);
  expect((await open().fetch(health, bindings, undefined)).status).toBe(200);
  expect(await list()).toEqual([]);
});

it('keeps first content skipped when a migrated singleton records earlier work', async () => {
  const db = (env as typeof env & { ARCHIVE_TARGET_DB: D1Database }).ARCHIVE_TARGET_DB;
  await applyD1Migrations(db, inject('migrations'));
  await db.prepare('UPDATE subscription_clock SET revision=1 WHERE id=1').run();
  const initialized = withFirstRun({ fetch: createServerApp().fetch }, { starter });
  expect((await initialized.fetch(new Request(bindings.APP_ORIGIN + '/health'), { ...bindings, DB: db }, undefined)).status).toBe(200);
  expect(await db.prepare('SELECT name FROM projects').all()).toMatchObject({ results: [] });
  expect(await db.prepare('SELECT * FROM vector_company_setup').first()).toBeNull();
  expect(await db.prepare('SELECT revision FROM subscription_clock WHERE id=1').first()).toEqual({ revision: 1 });
});
