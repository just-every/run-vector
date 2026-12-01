import assert from 'node:assert/strict';
import { withOperatorClient } from './operator-request.mjs';
import { beforePrivateNavigation, settleReads } from './collaboration-navigation.mjs';
import { openAdministrationForm } from './ui-administration-form.mjs';

export async function projectStatusesJourney({ page, runtime, capture, clause }) {
  await clause('PROJ-016', 'configure Idea, select named statuses and filter a paused overdue project', async () => {
    const { base } = runtime;
    const visit = async path => {
      await beforePrivateNavigation(page, base + path);
      await page.goto(base + path);
    };
    const call = (path, method = 'GET', data) => withOperatorClient(page.context(), async client => {
      const response = await client.fetch(base + '/api' + path, { method, headers: { Origin: base }, data });
      assert.equal(response.status(), 200);
      return response.json();
    });
    const submit = async (url, method, button) => {
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === base + '/api' + url && r.request().method() === method),
        button.click(),
      ]);
      assert.equal(response.status(), 200);
      return response.json();
    };

    await visit('/app/settings/workspace');
    const add = page.getByRole('form', { name: 'Add project status', exact: true });
    await add.getByLabel('Category').selectOption('backlog');
    await add.getByLabel('Status name').fill('Idea');
    await add.getByLabel('Color').fill('#7c3aed');
    await add.getByLabel('Description').fill('Collect ideas for future work.');
    const configuration = await submit('/settings/project-statuses', 'POST', add.getByRole('button', { name: 'Add status' }));
    const idea = configuration.projectStatuses.find(status => status.name === 'Idea');
    const started = configuration.projectStatuses.find(status => status.category === 'started');
    await page.locator('summary').filter({ hasText: /^Idea$/ }).waitFor();
    await capture('workspace-project-status-idea');

    const leadOperatorId = configuration.viewer.id;
    const { projects } = await call('/settings/projects', 'POST', {
      name: 'Overdue status journey', leadOperatorId, statusId: started.id, targetDate: '2000-01-02',
    });
    const overdue = projects.find(project => project.name === 'Overdue status journey');
    const draft = (await call('/settings/projects', 'POST', {
      name: 'Idea status journey', leadOperatorId, statusId: idea.id,
    })).projects.find(project => project.name === 'Idea status journey');
    await visit('/app/projects/' + overdue.id);
    await page.locator('.project-health--at-risk').waitFor();
    const edit = await openAdministrationForm(page, 'Edit project ' + overdue.name);
    await edit.getByLabel('Project status').selectOption({ label: 'Paused' });
    await submit('/settings/projects/' + overdue.id, 'PATCH', edit.getByRole('button', { name: 'Save project' }));
    await page.locator('.project-detail__badges .project-lifecycle').filter({ hasText: /^Paused$/ }).waitFor();
    await page.locator('.project-health--at-risk').waitFor({ state: 'detached' });
    const paused = await call('/projects/' + overdue.id);
    assert.deepEqual([paused.status.category, paused.health, paused.risks, paused.targetDate], ['paused', 'none', [], '2000-01-02']);

    await visit('/app/projects');
    await page.getByRole('button', { name: 'Reset filters', exact: true }).click();
    const category = page.getByRole('combobox', { name: 'Category', exact: true });
    const status = page.getByRole('combobox', { name: 'Status', exact: true });
    const overdueRow = page.getByRole('link', { name: 'Open ' + overdue.name, exact: true });
    const draftRow = page.getByRole('link', { name: 'Open ' + draft.name, exact: true });
    await category.selectOption('paused');
    await overdueRow.waitFor();
    await draftRow.waitFor({ state: 'detached' });
    await page.getByLabel('Category counts').getByText('Paused: 1', { exact: true }).waitFor();
    assert.equal(await overdueRow.locator('.project-health--at-risk').count(), 0);
    await capture('paused-project-portfolio');

    await category.selectOption('all');
    await status.selectOption(idea.id);
    await draftRow.getByText('Idea', { exact: true }).waitFor();
    await overdueRow.waitFor({ state: 'detached' });
    await page.getByLabel('Category counts').getByText('Backlog: 1', { exact: true }).waitFor();
    assert.equal(await status.locator('option:checked').textContent(), 'Idea (1)');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.getByRole('button', { name: 'Reset filters', exact: true }).click();
    await settleReads(page);

    await visit('/app/roadmap');
    const wide = page.viewportSize().width > 700;
    const roadmapProject = page.locator(wide
      ? `[data-roadmap-project="${overdue.id}"]` : `[data-roadmap-list-project="${overdue.id}"]`);
    await roadmapProject.getByText('Paused · none priority', { exact: true }).waitFor();
    if (wide) {
      const bar = roadmapProject.locator('.roadmap-mark--paused');
      await bar.getByRole('img', { name: 'Paused', exact: true }).waitFor();
      assert.match(await bar.evaluate(element => getComputedStyle(element).backgroundImage), /^repeating-linear-gradient/);
    }

    await visit('/app/settings/workspace');
    await page.locator('summary').filter({ hasText: /^Idea$/ }).click();
    const editStatus = page.getByRole('form', { name: 'Edit status Idea', exact: true });
    await editStatus.getByLabel('Status name').fill('Discovery');
    await editStatus.getByLabel('Color').fill('#0369a1');
    const renamed = await submit('/settings/project-statuses/' + idea.id, 'PATCH', editStatus.getByRole('button', { name: 'Save status' }));
    assert.deepEqual(renamed.projectStatuses.find(status => status.id === idea.id), {
      ...idea, name: 'Discovery', color: '#0369a1',
    });
    const remove = page.getByRole('form', { name: 'Remove status Discovery', exact: true });
    const backlog = configuration.projectStatuses.find(status => status.category === 'backlog' && status.id !== idea.id);
    await remove.getByLabel('Move projects to').selectOption(backlog.id);
    await submit('/settings/project-statuses/' + idea.id, 'DELETE', remove.getByRole('button', { name: 'Remove status' }));
    await visit('/app/projects/' + draft.id);
    await page.locator('.project-detail__badges .project-lifecycle').filter({ hasText: /^Backlog$/ }).waitFor();
  });
}
