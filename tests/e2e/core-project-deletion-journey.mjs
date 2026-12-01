import assert from 'node:assert/strict';
import { beforePrivateNavigation } from './collaboration-navigation.mjs';

export async function projectDeletionJourney({page, base, api, navigate, team, leadId, width, capture}) {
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

  const deleteInBrowser = async () => {
    await page.getByText('Manage ' + name, { exact: true }).click();
    await page.getByRole('button', { name: 'Delete project', exact: true }).click();
    await page.getByRole('button', { name: 'Delete project and keep issues', exact: true }).click();
    await page.waitForURL(portfolioUrl);
  };
  const restored = async (restores, identifiers) => {
    await page.waitForURL(projectUrl);
    await page.getByRole('heading', { name, exact: true }).waitFor();
    await page.getByText('Pilot milestone', { exact: true }).first().waitFor();
    await page.getByText('Project restored', { exact: true }).first().waitFor();
    const detail = await api(path);
    assert.equal(detail.id, project.id);
    assert.equal(detail.description, description);
    assert.deepEqual(detail.milestones.map(m => m.id), [milestone.id]);
    assert.equal(detail.activity.filter(e => e.kind === 'project.updated').length, 1);
    assert.equal(detail.activity.filter(e => e.kind === 'project.restored').length, restores);
    assert.deepEqual(detail.issues.map(i => i.identifier).sort(), identifiers.sort());
    assert.equal((await issue(first.identifier)).milestoneId, milestone.id);
  };
  const trashRow = async () => {
    await page.getByText('Recently deleted', { exact: true }).click();
    const row = page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });
    await row.waitFor();
    return row;
  };

  await navigate('/app' + path);
  await deleteInBrowser();
  const undo = page.getByRole('region', { name: 'Project Undo' }).getByRole('button', { name: 'Undo', exact: true });
  await undo.waitFor();
  if (width === 1440) await undo.click();
  else await page.keyboard.press('Control+z');
  await restored(1, [first.identifier, second.identifier]);

  await deleteInBrowser();
  const detached = await issue(second.identifier);
  assert.equal(detached.project, null);
  await api('/issues/' + second.identifier, 'PATCH', { expectedVersion: detached.version, projectId: destination.id });
  await beforePrivateNavigation(page, portfolioUrl);
  await page.reload();
  const row = await trashRow();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await capture('PROJ-017', `recently-deleted-${width}`, page);
  await row.getByRole('button', { name: 'Restore project' }).click();
  await restored(2, [first.identifier]);
  assert.equal((await issue(second.identifier)).project.id, destination.id);

  await deleteInBrowser();
  const pending = await trashRow();
  await pending.getByRole('button', { name: 'Delete permanently' }).click();
  await pending.getByRole('button', { name: 'Confirm permanent deletion' }).click();
  await pending.waitFor({ state: 'detached' });
  assert.equal((await issue(first.identifier)).id, first.id);
  assert.equal((await issue(second.identifier)).id, second.id);
  assert.equal((await issue(second.identifier)).project.id, destination.id);
}
