import assert from 'node:assert/strict';
import { beforePrivateNavigation } from './collaboration-navigation.mjs';

export async function projectDeletionJourney({page, memberPage, base, api, navigate, team, leadId, width, capture}) {
  const name = `Recoverable project ${width} ${Date.now()}`;
  const create = async name => (await api('/settings/projects', 'POST', { name, leadOperatorId: leadId })).projects.find(p => p.name === name);
  const project = await create(name);
  const destination = await create(`Reassignment project ${width} ${Date.now()}`);
  const path = '/projects/' + project.id;
  const projectUrl = base + '/app' + path;
  const portfolioUrl = base + '/app/projects';
  const milestone = (await api('/settings' + path + '/milestones', 'POST', { name: 'Pilot milestone' })).milestones[0];
  const description = 'Project decisions from the pilot.';
  await api('/settings' + path, 'PATCH', { description });
  const first = await api('/issues', 'POST', { title: 'Keep the pilot issue', teamId: team.id, projectId: project.id, milestoneId: milestone.id });
  const second = await api('/issues', 'POST', { title: 'Reassign the pilot issue', teamId: team.id, projectId: project.id });
  const issue = identifier => api('/issues/' + identifier);

  const deleteInBrowser = async actorPage => {
    await actorPage.getByText('Manage ' + name, { exact: true }).click();
    await actorPage.getByRole('button', { name: 'Delete project', exact: true }).click();
    await actorPage.getByRole('button', { name: 'Delete project and keep issues', exact: true }).click();
    await actorPage.waitForURL(portfolioUrl);
  };
  const restored = async (actorPage, restores, identifiers) => {
    await actorPage.waitForURL(projectUrl);
    await actorPage.getByRole('heading', { name, exact: true }).waitFor();
    await actorPage.getByText('Pilot milestone', { exact: true }).first().waitFor();
    await actorPage.getByText('Project restored', { exact: true }).first().waitFor();
    const detail = await api(path);
    assert.equal(detail.id, project.id);
    assert.equal(detail.description, description);
    assert.deepEqual(detail.milestones.map(m => m.id), [milestone.id]);
    assert.equal(detail.activity.filter(e => e.kind === 'project.updated').length, 1);
    assert.equal(detail.activity.filter(e => e.kind === 'project.restored').length, restores);
    assert.deepEqual(detail.issues.map(i => i.identifier).sort(), identifiers.sort());
    assert.equal((await issue(first.identifier)).milestoneId, milestone.id);
  };
  const trashRow = async actorPage => {
    await actorPage.getByText('Recently deleted', { exact: true }).click();
    const row = actorPage.getByRole('listitem').filter({ has: actorPage.getByText(name, { exact: true }) });
    await row.waitFor();
    return row;
  };

  await beforePrivateNavigation(memberPage, projectUrl);
  await memberPage.goto(projectUrl);
  await deleteInBrowser(memberPage);
  const undo = memberPage.getByRole('region', { name: 'Project Undo' }).getByRole('button', { name: 'Undo', exact: true });
  await undo.waitFor();
  if (width === 1440) await undo.click();
  else await memberPage.keyboard.press('Control+z');
  await restored(memberPage, 1, [first.identifier, second.identifier]);

  await deleteInBrowser(memberPage);
  const detached = await issue(second.identifier);
  assert.equal(detached.project, null);
  await api('/issues/' + second.identifier, 'PATCH', { expectedVersion: detached.version, projectId: destination.id });
  await beforePrivateNavigation(memberPage, portfolioUrl);
  await memberPage.reload();
  const row = await trashRow(memberPage);
  assert.equal(await row.getByRole('button', { name: 'Delete permanently' }).count(), 0);
  assert(await memberPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture('PROJ-017', `recently-deleted-${width}`, memberPage);
  await row.getByRole('button', { name: 'Restore project' }).click();
  await restored(memberPage, 2, [first.identifier]);
  assert.equal((await issue(second.identifier)).project.id, destination.id);

  await beforePrivateNavigation(memberPage, base + '/');
  await memberPage.goto(base + '/');
  await navigate('/app' + path);
  await deleteInBrowser(page);
  const pending = await trashRow(page);
  await pending.getByRole('button', { name: 'Delete permanently' }).click();
  await pending.getByRole('button', { name: 'Confirm permanent deletion' }).click();
  await pending.waitFor({ state: 'detached' });
  assert.equal((await issue(first.identifier)).id, first.id);
  assert.equal((await issue(second.identifier)).id, second.id);
  assert.equal((await issue(second.identifier)).project.id, destination.id);
}
