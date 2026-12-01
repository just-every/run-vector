import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { bootstrapOwner, createAdminRuntime } from './admin-runtime-support.mjs';
import { navigate } from './collaboration-navigation.mjs';
import { withOperatorClient } from './operator-request.mjs';
import { openTeam } from './settings-pane-support.mjs';

const runtime = createAdminRuntime(390, [], { port: 16050, inspectorPort: 16051 });
const { base } = runtime;
let browser;
try {
  runtime.initialize();
  await runtime.start();
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(20000);
  await bootstrapOwner(page, runtime);
  const api = (path, method = 'GET', data) => withOperatorClient(page.context(), async client => {
    const response = await client.fetch(base + '/api' + path, { method, headers: { Origin: base }, data });
    assert.ok(response.ok(), `${method} ${path} returned ${response.status()}`);
    return response.json();
  });
  const go = path => navigate(page, base + path);

  const state = await api('/settings/teams', 'POST', { name: 'Fulfilment', identifierPrefix: 'PACK' });
  const team = state.teams.find(t => t.identifierPrefix === 'PACK');
  const other = state.teams.find(t => t.id !== team.id);
  const statusId = team.statuses.find(status => status.category === 'started').id;
  const today = Date.now();
  const local = days => new Date(today + days * 86400000).toISOString().slice(0, 10) + 'T12:00';
  async function createCycle(name, start, end) {
    const { cycles } = await api('/settings/cycles', 'POST', {
      teamId: team.id, name, startsLocal: local(start), endsLocal: local(end),
    });
    return cycles.find(cycle => cycle.teamId === team.id && cycle.name === name);
  }
  const last = await createCycle('First dispatch', -10, -3);
  const live = await createCycle('Next dispatch', -2, 7);
  const carried = await api('/issues', 'POST', {
    teamId: team.id, statusId, cycleId: last.id, estimate: 7, title: 'Check dispatch labels',
  });
  const tick = await page.request.get(base + '/cdn-cgi/local/scheduled?cron=' + encodeURIComponent('* * * * *'));
  assert.equal(tick.status(), 200);
  const { snapshot } = await api('/cycles/' + last.id);
  assert.equal(snapshot.estimateTotal, 7);
  assert.equal((await api('/issues/' + carried.identifier)).cycle.id, live.id);

  async function changeScale(scale) {
    await openTeam(page, base, team, 'planning');
    const control = page.getByRole('combobox', { name: 'Estimate scale', exact: true });
    const saved = page.waitForResponse(r => r.url() === base + '/api/settings/teams/' + team.id && r.request().method() === 'PATCH');
    await control.selectOption(scale);
    assert.equal((await saved).status(), 200);
  }
  await changeScale('tshirt');
  await go('/app/new-issue');
  const form = page.locator('.new-issue-form');
  await form.getByLabel(/^Team/).selectOption(other.id);
  await form.getByText('Optional context', { exact: true }).click();
  await form.getByRole('spinbutton', { name: 'Estimate', exact: true }).fill('7');
  await form.getByLabel(/^Team/).selectOption(team.id);
  await expect(form.getByRole('combobox', { name: 'Estimate', exact: true })).toHaveValue('');
  await form.getByLabel(/^Title/).fill('Review the packing slip');
  await form.getByLabel('Status', { exact: true }).selectOption(statusId);
  await form.getByRole('combobox', { name: 'Cycle', exact: true }).selectOption(live.id);
  await form.getByRole('combobox', { name: 'Estimate', exact: true }).selectOption({ label: 'M' });
  const creating = page.waitForResponse(r => r.url() === base + '/api/issues' && r.request().method() === 'POST');
  await form.getByRole('button', { name: 'Create issue', exact: true }).click();
  const created = await creating;
  assert.equal(created.status(), 201);
  const issue = await created.json();
  assert.equal(issue.estimate, 3);
  await expect(page.getByText('Estimate: M', { exact: true })).toBeVisible();
  await go('/app');
  const row = page.locator(`.stream-row[data-issue-identifier="${issue.identifier}"]`);
  await expect(row.getByText('M', { exact: true })).toBeVisible();
  await expect(row).toBeEnabled();
  await row.press('e');
  const keyboardEditor = page.getByRole('dialog', { name: 'Change estimate', exact: true });
  await expect(keyboardEditor.getByRole('combobox', { name: 'Estimate' }).locator('option:checked')).toHaveText('M');
  await keyboardEditor.getByRole('button', { name: 'Close', exact: true }).click();
  await go('/app/cycles/' + live.id);
  const progress = page.getByRole('region', { name: 'Cycle progress', exact: true });
  await expect(progress).toContainText('0 / 10 points completed');

  // The carried issue keeps its off-scale seven points until a person re-estimates it.
  async function editCarried(choice, displayed) {
    await go('/app/issues/' + carried.identifier);
    await page.getByRole('button', { name: 'Edit estimate', exact: true }).click();
    const editor = page.getByRole('combobox', { name: 'Issue estimate', exact: true });
    if (choice === 'M') await expect(editor.locator('option:checked')).toHaveText('7 points');
    await editor.selectOption({ label: choice });
    await page.getByRole('button', { name: 'Save estimate', exact: true }).click();
    await expect(page.getByText('Estimate: ' + displayed, { exact: true })).toBeVisible();
  }
  await editCarried('M', 'M');
  await go('/app/cycles/' + live.id);
  await expect(progress).toContainText('0 / 6 points completed');
  await changeScale('fibonacci');
  await editCarried('13', '13 points');
  await changeScale('exponential');
  await editCarried('16', '16 points');

  await go('/app/cycles/' + last.id);
  const frozen = page.getByRole('region', { name: 'Frozen cycle snapshot', exact: true });
  await expect(frozen).toContainText('7 recorded estimate points');
  await expect(frozen.getByRole('row', { name: new RegExp(carried.identifier) })).toContainText('7 points');
  assert.deepEqual((await api('/cycles/' + last.id)).snapshot, snapshot);
  console.log('[TEAM-005] Team estimate scales, Current, live cycle points and frozen history passed.');
} finally {
  await browser?.close();
  await runtime.stop();
}
