import { Hono } from 'hono';
import { createApiApp } from '../../src/core/app/api';
import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { setupIntegrations } from './integration-fixture';
import { bindings, invite, request } from './base-auth-fixture';
import type { ProjectDetail } from '../../src/core/features/projects';

it('[PROJ-016] workspace roles, category behavior and atomic status replacement through native routes', async () => {
  const f = await setupIntegrations();
  const member = await invite('status-member@base.test', f.cookie, 'member');
  const admin = await invite('status-admin@base.test', f.cookie, 'admin');
  const path = '/settings/project-statuses';
  const status = (category: string) => f.initial.projectStatuses.find(item => item.category === category)!;
  const backlog = status('backlog'), started = status('started'), paused = status('paused');
  expect(started.name).toBe('In Progress');

  const input = { category: 'backlog', name: 'Idea', color: '#7C3AED', description: 'Collect proposals.' };
  const memberCall = (url: string, method: string, body: unknown) => request('/api' + url, method, body, member);
  expect((await memberCall(path, 'POST', input)).status).toBe(403);

  const state = await f.mutate(path, 'POST', input);
  const idea = state.projectStatuses.find(item => item.name === input.name)!;
  expect(idea).toMatchObject({ category: 'backlog', color: '#7c3aed', description: 'Collect proposals.' });
  const ideaPath = path + '/' + idea.id;
  expect((await memberCall(ideaPath, 'PATCH', { name: 'Member edit' })).status).toBe(403);
  expect((await memberCall(ideaPath + '/order', 'PUT', { direction: 'up' })).status).toBe(403);
  expect((await memberCall(ideaPath, 'DELETE', { destinationStatusId: backlog.id })).status).toBe(403);

  const update = await request('/api' + ideaPath, 'PATCH', { name: 'Discovery', color: '#0369a1' }, admin);
  expect(update.status).toBe(200);
  expect((await f.call(ideaPath, 'PATCH', { category: 'paused' })).status).toBe(400);
  const reordered = await f.mutate(ideaPath + '/order', 'PUT', { direction: 'up' });
  expect(reordered.projectStatuses.filter(s => s.category === 'backlog').map(s => s.id)).toEqual([idea.id, backlog.id]);

  const projects = await f.mutate('/settings/projects', 'POST', {
    name: 'Overdue delivery', leadOperatorId: f.owner, statusId: started.id, targetDate: '2000-01-02',
  });
  const overdue = projects.projects.find(project => project.name === 'Overdue delivery')!;
  const drafted = await f.mutate('/settings/projects', 'POST', {
    name: 'Draft proposal', leadOperatorId: f.owner, statusId: idea.id,
  });
  const proposal = drafted.projects.find(project => project.name === 'Draft proposal')!;
  const detail = async (id: string): Promise<ProjectDetail> => {
    const response = await f.call('/projects/' + id);
    expect(response.status).toBe(200);
    return response.json();
  };
  expect(await detail(overdue.id)).toMatchObject({ health: 'at-risk', risks: [{ kind: 'target-date' }] });
  expect((await memberCall('/settings/projects/' + overdue.id, 'PATCH', { statusId: paused.id })).status).toBe(200);
  expect(await detail(overdue.id)).toMatchObject({ status: { id: paused.id, category: 'paused' }, targetDate: '2000-01-02', health: 'none', risks: [] });

  const token = (await f.issueToken(['projects:read', 'projects:write', 'metadata:read'])).token;
  const metadata = await f.api(token, '/metadata');
  expect(metadata.status).toBe(200);
  expect(await metadata.json()).toMatchObject({ projectStatuses: expect.arrayContaining([paused]) });
  expect((await f.api(token, '/projects/' + overdue.id, 'PATCH', { lifecycle: 'planned', statusId: paused.id })).status).toBe(400);
  expect(await detail(overdue.id)).toMatchObject({ status: paused, health: 'none' });
  const apiList = await f.api(token, '/projects?category=paused&status=' + paused.id + '&limit=1');
  expect(apiList.status).toBe(200);
  expect(await apiList.json()).toMatchObject({ total: 1, projects: [{ id: overdue.id }], statusCounts: { [paused.id]: 1 } });

  const portfolio = async (query: string) => {
    const response = await f.call('/projects?' + query);
    expect(response.status).toBe(200);
    return response.json<{ projects: ProjectDetail[]; counts: Record<string, number>; statusCounts: Record<string, number>; categoryCounts: Record<string, number> }>();
  };
  expect(await portfolio('category=paused')).toMatchObject({
    projects: [{ id: overdue.id }], counts: { paused: 1 }, categoryCounts: { paused: 1 }, statusCounts: { [paused.id]: 1 },
  });
  expect((await portfolio('health=at-risk')).projects).toEqual([]);
  expect(await portfolio('status=' + idea.id)).toMatchObject({
    projects: [{ id: proposal.id, status: { name: 'Discovery', color: '#0369a1' } }], categoryCounts: { backlog: 1 },
  });
  expect((await f.call(path + '/' + paused.id, 'DELETE', { destinationStatusId: backlog.id })).status).toBe(409);
  const anotherWorkspace = '01K00000000000000000000100';
  await env.DB.prepare('INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES(?,?,?,?,?)')
    .bind(anotherWorkspace, 'Foreign workspace', 'UTC', '2026-01-01', '2026-01-01').run();
  const foreignStatus = await env.DB.prepare("SELECT id FROM project_statuses WHERE workspace_id=? AND category='backlog'")
    .bind(anotherWorkspace).first<string>('id');
  expect(foreignStatus).toBeTruthy();
  // The installation bootstrap admits one workspace. Exercise the native API
  // mount directly for this deliberately multi-workspace fixture.
  const api = new Hono().route('/api', createApiApp());
  const foreignCall = (url: string, method: string, body: unknown) =>
    api.request(bindings.APP_ORIGIN + '/api' + url, {
      method, body: JSON.stringify(body),
      headers: {
        cookie: f.cookie, Origin: bindings.APP_ORIGIN, host: new URL(bindings.APP_ORIGIN).host,
        'content-type': 'application/json',
      },
    }, bindings);
  expect((await foreignCall(path + '/' + foreignStatus, 'PATCH', { name: 'Foreign edit' })).status).toBe(404);
  expect((await foreignCall('/settings/projects', 'POST', { name: 'Foreign status', leadOperatorId: f.owner, statusId: foreignStatus })).status).toBe(404);
  expect((await foreignCall(ideaPath, 'DELETE', { destinationStatusId: foreignStatus })).status).toBe(404);
  await env.DB.prepare('DELETE FROM workspace_settings WHERE id=?').bind(anotherWorkspace).run();
  await f.mutate(ideaPath, 'DELETE', { destinationStatusId: backlog.id });
  expect(await detail(proposal.id)).toMatchObject({ status: { id: backlog.id } });
  expect((await portfolio('status=' + idea.id)).projects).toEqual([]);
  const mappings = await env.DB.prepare(`SELECT json_extract(d.next_value_json, '$.destinationStatusId') AS destination
    FROM audit_records a JOIN administration_audit_details d ON d.audit_id=a.id
    WHERE a.action='project_status.removed' AND a.subject_id=?`).bind(idea.id).all();
  expect(mappings.results).toEqual([{ destination: backlog.id }]);
  expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
}, 60000);
