import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { createWebhookProtocol } from '../../vendor/base/integrations/core/webhook.ts';

export async function triageRoutingJourney({ page, runtime }) {
  const { base } = runtime;
  const send = async (path, method = 'GET', data, status = 200) => {
    const response = await page.request.fetch(base + '/api' + path, { method, headers: { Origin: base }, data });
    assert.equal(response.status(), status, 'Native route ' + path);
    return response.json();
  };
  const { teams, viewer } = await send('/settings/administration');
  const team = teams.find(team => team.name === runtime.config.DEFAULT_TEAM_NAME);
  const source = await send('/settings/integrations/sources', 'POST', {
    name: 'Routing browser source', sourceId: 'routing-browser', teamId: team.id,
  }, 201);

  await page.goto(base + '/app/settings/workspace');
  const form = page.getByRole('form', { name: 'Triage routing rules' });
  for (const name of ['General reports', 'Browser priority rule']) {
    await form.getByRole('button', { name: 'Add rule' }).click();
    const draft = form.getByRole('group', { name: 'New rule', exact: true });
    await draft.getByLabel('Match reports by').selectOption('source');
    await draft.getByLabel('Source ID', { exact: true }).fill(source.sourceId);
    await draft.getByLabel('Destination team').selectOption(team.id);
    await draft.getByLabel('Assignee').selectOption(viewer.id);
    await draft.getByLabel('Priority').selectOption(name === 'General reports' ? 'low' : 'urgent');
    await draft.getByLabel('Rule name').fill(name);
  }
  await form.getByRole('group', { name: 'Browser priority rule' }).getByRole('button', { name: 'Move up' }).click();
  await form.getByRole('button', { name: 'Save routing rules' }).click();
  await expect(form.getByText('Routing rules saved.')).toBeVisible();
  await page.reload();
  await expect(form.getByRole('group', { name: 'Browser priority rule' }).getByRole('button', { name: 'Move up' })).toBeDisabled();

  const protocol = createWebhookProtocol({
    resolveDestination: async () => source.receiver,
    signingKey: async () => Buffer.from(source.secret, 'hex'),
  });
  const body = JSON.stringify({
    teamId: team.id, title: 'Browser routing proof', sourceRecordId: 'route-proof',
    sourceRevisionId: 'first', observedAt: new Date().toISOString(),
  });
  const signed = await protocol.prepare({
    id: crypto.randomUUID(), tenant: source.workspaceId, destinationId: source.sourceId,
    event: 'signal.revision', protocol: 'webhook', body,
  }, Date.now());
  const published = await page.request.post(source.receiver, { data: body, headers: signed.headers });
  assert.equal(published.status(), 200);
  const { identifier } = await published.json();

  await page.goto(base + '/app/issues/' + identifier);
  await page.getByText('History', { exact: true }).click();
  await expect(page.getByText('Routed by Browser priority rule', { exact: true })).toBeVisible();

  const decision = page.locator('.decision-panel');
  if (page.viewportSize().width === 390) {
    await decision.getByRole('button', { name: /^(Adjust routing and reason|Routing)$/ }).click();
  }
  await expect(decision.getByLabel('Assignee', { exact: true })).toHaveValue(viewer.id);
  await expect(decision.getByLabel('Priority', { exact: true })).toHaveValue('urgent');
  const accepted = page.waitForResponse(response =>
    response.url() === base + '/api/issues/' + identifier + '/accept' && response.request().method() === 'POST');
  await decision.getByRole('button', { name: 'Accept and route work', exact: true }).click();
  assert.equal((await accepted).status(), 200);
  const issue = await send('/issues/' + identifier);
  assert.equal(issue.assignee.id, viewer.id);
  assert.equal(issue.priority, 'urgent');
  assert.equal(issue.status.category, 'unstarted');
}
