import { expect, it } from 'vitest';
import { projectPortfolioSchema } from '../../src/core/features/projects/ui/data';
import { savedViewSchema } from '../../src/core/features/views/schema';
import { roleWorkspace } from './role-fixture';

it('[VIEW-009] a shared lead and health filter uses the receiving Member’s project access', async () => {
  const f = await roleWorkspace();
  const team = (await f.mutate('/settings/teams', 'POST', {
    name: 'Restricted design', identifierPrefix: 'VIEWPRJ', isPrivate: true,
  })).teams.find(team => team.name === 'Restricted design')!;
  const createProject = async (name: string, teamId: string, leadOperatorId: string, targetDate: string | null) => {
    const project = (await f.mutate('/settings/projects', 'POST', { name, leadOperatorId, targetDate }))
      .projects.find(project => project.name === name)!;
    await f.mutate('/settings/projects/' + project.id, 'PATCH', { lifecycle: 'active' });
    await f.create({ teamId, projectId: project.id, title: name + ' task' });
    return project;
  };
  const match = await createProject('Public match', f.team.id, f.lead.id, '2020-01-01');
  const restricted = await createProject('Private match', team.id, f.lead.id, '2020-01-01');
  await createProject('Different lead', f.team.id, f.member.id, '2020-01-01');
  await createProject('Different health', f.team.id, f.lead.id, null);
  const definition = { name: 'Design portfolio', surface: 'projects', query: { lead: f.lead.id, health: 'at-risk' } };
  const badView = await f.lead.call('/views', 'POST', { ...definition, query: { ...definition.query, at: '2020-01-01T00:00:00Z' } });
  expect(badView.status).toBe(400);
  const created = await f.lead.call('/views', 'POST', { ...definition, isShared: true });
  expect(created.status, await created.clone().text()).toBe(201);
  const view = savedViewSchema.parse(await created.json());
  expect(view).toMatchObject({ ...definition, isShared: true, layout: 'list', ownerOperatorId: f.lead.id });
  const path = '/views/' + view.id;
  expect((await f.member.call(path, 'PATCH', { name: 'Reader edit' })).status).toBe(403);
  expect((await f.lead.call(path, 'PATCH', { layout: 'board' })).status).toBe(400);
  expect((await f.lead.call(path, 'PATCH', { query: { category: 'backlog' } })).status).toBe(400);

  const read = async (expectedIds: string[]) => {
    const response = await f.member.call(path);
    expect(response.status).toBe(200);
    const received = savedViewSchema.parse(await response.json());
    expect(received).toEqual(view);
    if (received.surface !== 'projects') throw new Error('Expected a project view');
    const portfolio = await f.member.call('/projects?' + new URLSearchParams(received.query));
    expect(portfolio.status).toBe(200);
    const data = projectPortfolioSchema.parse(await portfolio.json());
    expect(data.projects.map(project => project.id).sort()).toEqual(expectedIds.sort());
    expect(data.counts['at-risk']).toBe(expectedIds.length);
  };
  await read([match.id]);
  await f.mutate(`/settings/teams/${team.id}/members/${f.member.id}`, 'PUT', { role: 'member' });
  await read([match.id, restricted.id]);
  await f.mutate(`/settings/teams/${team.id}/members/${f.member.id}`, 'DELETE');
  await read([match.id]);

  const revised = await f.lead.call(path, 'PATCH', { query: { ...definition.query, health: 'unknown' } });
  expect(revised.status, await revised.clone().text()).toBe(200);
  const copy = await f.member.call(path + '/duplicate', 'POST', { name: 'My design portfolio' });
  expect(copy.status, await copy.clone().text()).toBe(201);
  const duplicate = savedViewSchema.parse(await copy.json());
  expect(duplicate).toMatchObject({ surface: 'projects', isShared: false, ownerOperatorId: f.member.id, query: { lead: f.lead.id, health: 'unknown' } });
  expect((await f.lead.call('/views/' + duplicate.id)).status).toBe(404);
  expect((await f.lead.call(path, 'PATCH', { isShared: false })).status).toBe(200);
  expect((await f.member.call(path)).status).toBe(404);
});
