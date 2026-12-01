import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { request } from './base-auth-fixture';
import { provePopulatedUpgrade } from './populated-upgrade';
import { sampleBindings } from './sample-auth-fixture';
import type { ProjectDetail } from '../../src/core/features/projects';

it('[PROJ-016] a populated four-lifecycle installation keeps every displayed status and its project data', async () => {
  const lifecycles = [
    ['planned', 'Planned', 'planned'],
    ['active', 'Active', 'started'],
    ['completed', 'Completed', 'completed'],
    ['canceled', 'Canceled', 'canceled'],
  ] as const;
  let session = '';
  await provePopulatedUpgrade('0142_project_statuses.sql', {
    added: ['table project_statuses', 'index project_statuses_workspace_order', 'view project_status_defaults',
      'trigger project_statuses_workspace_defaults', 'index projects_status'],
    changed: ['table projects'], removed: [],
  }, ['projects'], async cookie => {
    session = cookie;
    for (const [lifecycle] of lifecycles) {
      await env.DB.prepare(`INSERT INTO projects(id,workspace_id,name,description,lead_operator_id,lifecycle,created_at,updated_at)
        SELECT upper(hex(randomblob(13))),workspace_id,?,'Before upgrade',id,?,'2026-10-01','2026-10-01'
        FROM operators WHERE email=?`).bind('Upgrade ' + lifecycle, lifecycle, sampleBindings.FIRST_OWNER_EMAIL).run();
    }
  });
  const response = await request('/api/projects', 'GET', undefined, session, sampleBindings);
  expect(response.status, await response.clone().text()).toBe(200);
  const { projects } = await response.json<{ projects: ProjectDetail[] }>();
  for (const [lifecycle, name, category] of lifecycles) {
    expect(projects.find(project => project.name === 'Upgrade ' + lifecycle)).toMatchObject({
      description: 'Before upgrade', lifecycle, status: { name, category, id: expect.any(String) },
    });
  }
}, 180000);
