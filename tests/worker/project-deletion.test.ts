import { expect, it, vi } from 'vitest';
import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { createApiApp } from '../../src/core/app/api';
import { scheduled } from '../../src/core/app/scheduled';
import { bindings, invite, signIn } from './base-auth-fixture';
import { roleWorkspace, snapshot } from './role-fixture';

const list = '/settings/project-deletions';
const watched = ['projects', 'project_deletions', 'project_deleted_memberships', 'project_activity', 'issues', 'issue_activity', 'audit_records'];
async function json(response: Promise<Response>, status = 200) {
  const result = await response;
  expect(result.status, await result.clone().text()).toBe(status);
  return result.json() as Promise<any>;
}

it('[PROJ-017 ROLE-002 OPS-001] applies current team and workspace visibility to deleted projects', async () => {
  const f = await roleWorkspace();
  const name = 'Confidential project';
  const project = (await f.mutate('/settings/projects', 'POST', { name, leadOperatorId: f.lead.id })).projects.find(p => p.name === name)!;
  const destination = (await f.mutate('/settings/projects', 'POST', { name: 'Public destination', leadOperatorId: f.lead.id })).projects.find(p => p.name === 'Public destination')!;
  const issue = await f.create({ teamId: f.team.id, projectId: project.id });
  const issuePath = '/issues/' + issue.identifier;
  const projectPath = '/projects/' + project.id;
  const trashPath = list + '/' + project.id;
  const adminList = () => json(f.admin.call(list));
  const leadList = () => json(f.lead.call(list));
  expect((await f.call(`/settings/teams/${f.team.id}/privacy`, 'PUT', { isPrivate: true })).status).toBe(200);
  expect((await f.admin.call(projectPath)).status).toBe(404);
  const { undo } = await json(f.lead.call('/settings' + projectPath, 'DELETE'));
  expect((await leadList()).projects).toContainEqual(expect.objectContaining({ id: project.id }));

  const detached = await json(f.call(issuePath));
  const moved = await json(f.call(issuePath, 'PATCH', { expectedVersion: detached.version, projectId: destination.id }));
  await json(f.call(issuePath, 'PATCH', { expectedVersion: moved.version, projectId: null }));
  expect((await adminList()).projects.some((row: {id: string}) => row.id === project.id)).toBe(false);
  const before = await snapshot(watched);
  for (const action of ['undo', 'restore', 'purge'])
    expect((await f.admin.call(trashPath + '/' + action, 'POST', { deletionId: undo.deletionId })).status).toBe(404);
  expect(await snapshot(watched)).toEqual(before);

  expect((await f.call(`/settings/teams/${f.team.id}/members/${f.lead.id}`, 'DELETE')).status).toBe(200);
  expect((await leadList()).projects.some((row: {id: string}) => row.id === project.id)).toBe(false);
  expect((await f.lead.call(trashPath + '/restore', 'POST', { deletionId: undo.deletionId })).status).toBe(404);
  expect((await f.call(`/settings/teams/${f.team.id}/members/${f.admin.id}`, 'PUT', { role: 'member' })).status).toBe(200);
  expect((await adminList()).projects).toContainEqual(expect.objectContaining({ id: project.id }));
  await json(f.admin.call(trashPath + '/restore', 'POST', { deletionId: undo.deletionId }));
  expect(await json(f.call(issuePath))).toMatchObject({ id: issue.id, project: null });

  const foreignWorkspace = '01K00000000000000000000110';
  const foreign = (await f.mutate('/settings/projects', 'POST', { name: 'Foreign tombstone', leadOperatorId: f.lead.id })).projects.find(p => p.name === 'Foreign tombstone')!;
  const foreignDeletion = (await json(f.call('/settings/projects/' + foreign.id, 'DELETE'))).undo;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES(?,'Other workspace','UTC','now','now')").bind(foreignWorkspace),
    env.DB.prepare('UPDATE projects SET workspace_id=? WHERE id=?').bind(foreignWorkspace, foreign.id),
  ]);
  // Mount the authenticated API directly because installation bootstrap expects one workspace.
  const api = new Hono().route('/api', createApiApp());
  const call = (path: string, method = 'GET', payload?: unknown) => api.request(bindings.APP_ORIGIN + '/api' + path, {
    method, headers: { origin: bindings.APP_ORIGIN, host: new URL(bindings.APP_ORIGIN).host, cookie: f.cookie, 'content-type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  }, bindings);
  try {
    expect((await json(call(list))).projects.some((row: {id: string}) => row.id === foreign.id)).toBe(false);
    const foreignBefore = await snapshot(watched);
    for (const action of ['undo', 'restore', 'purge'])
      expect((await call(`${list}/${foreign.id}/${action}`, 'POST', { deletionId: foreignDeletion.deletionId })).status).toBe(404);
    expect(await snapshot(watched)).toEqual(foreignBefore);
  } finally {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM project_activity WHERE project_id=?').bind(foreign.id),
      env.DB.prepare('DELETE FROM projects WHERE id=?').bind(foreign.id),
      env.DB.prepare('DELETE FROM workspace_settings WHERE id=?').bind(foreignWorkspace),
    ]);
  }
});

it('[PROJ-017] restores the same project twice, preserves replaced membership and purges once after retention', { timeout: 30_000 }, async () => {
  const f = await roleWorkspace();
  const name = 'Recoverable Beacon';
  const makeProject = async (name: string) =>
    (await f.mutate('/settings/projects', 'POST', { name, leadOperatorId: f.lead.id })).projects.find(p => p.name === name)!;
  const [project, destination] = [await makeProject(name), await makeProject('Beacon destination')];
  const detailPath = '/projects/' + project.id;
  const editPath = '/settings' + detailPath;
  const deletedPath = list + '/' + project.id;
  const milestone = (await json(f.call(editPath + '/milestones', 'POST', { name: 'Pilot', description: 'Run the clinic pilot' }))).milestones[0];
  await f.mutate(editPath, 'PATCH', { description: 'Keep the decisions and the history.', lifecycle: 'active' });
  const document = await json(f.call('/documents', 'POST', {
    parentKind: 'project', parentId: project.id, title: 'Pilot decisions', body: 'Plan kept across deletion.',
  }), 201);
  const dependencyPath = detailPath + '/dependencies/' + destination.id;
  const edge = (await json(f.call(dependencyPath, 'PUT'))).directDependencies.blockedBy[0];
  const first = await f.create({ teamId: f.team.id, projectId: project.id, milestoneId: milestone.id });
  const second = await f.create({ teamId: f.team.id, projectId: project.id, description: 'Retain this issue.' });
  const issue = (identifier: string) => json(f.call('/issues/' + identifier));
  const detail = () => json(f.call(detailPath));
  const deleteAsLead = async () => (await json(f.lead.call(editPath, 'DELETE'))).undo;
  const restoreAction = (action: string, deletionId: string, call = f.lead.call) =>
    call(deletedPath + '/' + action, 'POST', { deletionId });
  const leadEmail = await env.DB.prepare('SELECT email FROM operators WHERE id=?').bind(f.lead.id).first<string>('email');
  const otherSession = f.as({cookie: await signIn(leadEmail!)});
  const viewer = f.as({cookie: await invite('project-viewer@roles.test', f.cookie, 'viewer')});
  for (const call of [f.member.call, f.guest.call, viewer])
    expect((await call(editPath, 'DELETE')).status).toBe(403);

  const start = Date.now();
  try {
    vi.setSystemTime(start);
    const undo = await deleteAsLead();
    expect(undo).toMatchObject({ projectId: project.id, expiresAt: start + 10_000 });
    expect((await f.call(detailPath)).status).toBe(404);
    expect((await f.call('/documents/' + document.id)).status).toBe(404);
    expect((await json(f.call('/projects/' + destination.id))).directDependencies.blocking).toEqual([]);
    expect((await f.lead.call(editPath, 'PATCH', { name: 'Hidden mutation' })).status).toBe(404);
    for (const path of ['/projects?includeArchived=true', '/roadmap', '/search?q=Recoverable', '/metadata'])
      expect(JSON.stringify(await json(f.call(path)))).not.toContain(project.id);
    expect(await issue(first.identifier)).toMatchObject({ id: first.id, project: null, milestoneId: null });
    expect((await json(f.lead.call(list))).projects).toEqual([
      expect.objectContaining({ id: project.id, deletedBy: expect.any(String), deletedAt: new Date(start).toISOString() }),
    ]);
    expect((await json(f.member.call(list))).projects).toEqual([]);
    const beforeRefusals = await snapshot(watched);
    for (const call of [otherSession, f.member.call, f.guest.call, viewer])
      expect((await restoreAction('undo', undo.deletionId, call)).status).toBe(403);
    for (const call of [f.member.call, f.guest.call, viewer])
      expect((await restoreAction('restore', undo.deletionId, call)).status).toBe(403);
    expect((await restoreAction('purge', undo.deletionId)).status).toBe(403);
    expect(await snapshot(watched)).toEqual(beforeRefusals);

    vi.setSystemTime(start + 9_999);
    expect(await json(restoreAction('undo', undo.deletionId))).toEqual({ projectId: project.id });
    const assertHistory = async (restores: number, members: string[]) => {
      const restored = await detail();
      expect(restored).toMatchObject({ id: project.id, description: 'Keep the decisions and the history.',
        milestones: [expect.objectContaining({ id: milestone.id, name: milestone.name })] });
      expect(restored.directDependencies.blockedBy).toEqual([edge]);
      expect(await json(f.call('/documents/' + document.id))).toMatchObject({ id: document.id, body: document.body });
      expect(restored.activity.filter((row: {kind: string}) => row.kind === 'project.updated')).toHaveLength(1);
      expect(restored.activity.filter((row: {kind: string}) => row.kind === 'project.restored')).toHaveLength(restores);
      expect(restored.issues.map((row: {id: string}) => row.id).sort()).toEqual(members.sort());
      expect(await issue(first.identifier)).toMatchObject({ id: first.id, project: {id: project.id}, milestoneId: milestone.id });
    };
    await assertHistory(1, [first.id, second.id]);

    const secondUndo = await deleteAsLead();
    const reassigned = await issue(second.identifier);
    await json(f.call('/issues/' + second.identifier, 'PATCH', { expectedVersion: reassigned.version, projectId: destination.id }));
    const beforeStale = await snapshot(watched);
    expect((await restoreAction('undo', undo.deletionId)).status).toBe(409);
    vi.setSystemTime(secondUndo.expiresAt);
    expect((await restoreAction('undo', secondUndo.deletionId)).status).toBe(409);
    expect(await snapshot(watched)).toEqual(beforeStale);
    const deleted = (await json(f.lead.call(list))).projects.find((entry: {id: string}) => entry.id === project.id);
    expect(await json(restoreAction('restore', deleted.deletionId))).toEqual({ projectId: project.id });
    await assertHistory(2, [first.id]);
    expect(await issue(second.identifier)).toMatchObject({ id: second.id, project: {id: destination.id} });

    const lastUndo = await deleteAsLead();
    const { days, projects } = await json(f.call(list));
    expect(days).toBe(30);
    const purgeAt = Date.parse(projects.find((entry: { id: string }) => entry.id === project.id).purgeAt);
    expect(purgeAt).toBe(Date.now() + 30 * 86_400_000);
    vi.setSystemTime(purgeAt - 1);
    await scheduled({ scheduledTime: Date.now() }, bindings);
    const afterRetention = f.as({ cookie: await signIn() });
    expect((await json(afterRetention(list))).projects.some((entry: { id: string }) => entry.id === project.id)).toBe(true);
    vi.setSystemTime(purgeAt);
    const expired = await snapshot(watched);
    expect((await restoreAction('purge', lastUndo.deletionId, afterRetention)).status).toBe(409);
    expect(await snapshot(watched)).toEqual(expired);
    await scheduled({ scheduledTime: Date.now() }, bindings);
    await scheduled({ scheduledTime: Date.now() }, bindings);
    expect((await afterRetention(detailPath)).status).toBe(404);
    expect((await afterRetention('/documents/' + document.id)).status).toBe(404);
    expect((await restoreAction('restore', lastUndo.deletionId, afterRetention)).status).toBe(404);
    const state = await snapshot(['projects', 'project_activity', 'audit_records']);
    expect(state.projects.some(row => row.id === project.id)).toBe(false);
    expect(state.project_activity.some(row => row.project_id === project.id)).toBe(false);
    expect(state.audit_records.filter(row => row.subject_id === project.id && row.action === 'project.purged')).toEqual([
      expect.objectContaining({ subject_identifier: project.id, actor_kind: 'automation' }),
    ]);
    expect(await json(afterRetention('/issues/' + first.identifier))).toMatchObject({ id: first.id, project: null, milestoneId: null });
    expect(await json(afterRetention('/issues/' + second.identifier))).toMatchObject({ id: second.id, description: 'Retain this issue.', project: {id: destination.id} });
  } finally {
    vi.useRealTimers();
  }
});
