import { env } from 'cloudflare:workers';
import { applyD1Migrations } from 'cloudflare:test';
import { expect, inject, it } from 'vitest';
import { bootstrapWorkspace } from '../../src/core/features/bootstrap/repository';
import { applyCompanyContent } from '../../src/core/features/first-run/company';
import { bindings, request, signIn } from './base-auth-fixture';

it('publishes fresh company content once and keeps the staff projects private', async () => {
  await applyD1Migrations(env.DB, inject('migrations'));
  const content = {
    offers: [{ name: 'Route planning' }, { name: 'Field sync' }, { name: 'Route planning' }],
    about: 'Private planning context',
    email: 'support@northwind.example',
  };
  // The installer writes its answers before the native owner bootstrap.
  await applyCompanyContent(bindings, content);
  expect(await (await request('/setup/state')).json()).toEqual({ state: 'unclaimed' });
  expect(await (await request('/')).text()).not.toContain('support@northwind.example');
  await Promise.all([
    bootstrapWorkspace(env.DB, bindings, undefined, true),
    bootstrapWorkspace(env.DB, bindings, undefined, true),
  ]);
  const owner = await signIn();
  const lobby = await (await request('/')).text();
  expect(lobby).toContain('mailto:support@northwind.example');
  expect(lobby).not.toContain('Private planning context');
  expect((await request('/api/projects')).status).toBe(401);
  expect(await (await request('/api/setup', 'GET', undefined, owner)).json()).toMatchObject({ owner: true, completed: true });
  const portfolio = await (await request('/api/projects', 'GET', undefined, owner)).json() as {
    projects: Array<{ id: string; name: string; lifecycle: string }>;
  };
  expect(portfolio.projects).toMatchObject([
    { name: 'Field sync', lifecycle: 'planned' },
    { name: 'Route planning', lifecycle: 'planned' },
  ]);
  const project = portfolio.projects[0];
  const path = '/api/settings/projects/' + project.id;
  expect((await request(path, 'PATCH', { name: 'Owner plan' }, owner)).status).toBe(200);

  await applyCompanyContent(bindings, { ...content, email: 'changed@northwind.example' });
  await bootstrapWorkspace(env.DB, bindings, undefined, true);
  expect(await (await request('/')).text()).toContain('mailto:support@northwind.example');
  const edited = await (await request('/api/projects/' + project.id, 'GET', undefined, owner)).json();
  expect(edited).toMatchObject({ name: 'Owner plan', description: 'Private planning context' });
  expect(await env.DB.prepare("SELECT actor_reference FROM audit_records WHERE action='workspace.company_setup'").all())
    .toMatchObject({ results: [{ actor_reference: 'automation:installer' }] });
});
