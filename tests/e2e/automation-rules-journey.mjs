import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { createUiRuntime } from './ui-runtime-support.mjs';
import { openAuthenticatedPage, signIn } from './ui-runtime-auth.mjs';
import { navigate } from './collaboration-navigation.mjs';

async function exerciseWorkflowRules({ page, runtime, cookie, team }) {
  const send = async (path, body) => {
    const response = await runtime.req('/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Cookie: cookie, Origin: runtime.base, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    assert.ok(response.ok, path + ' returned ' + response.status);
    return response.json();
  };
  const labelName = 'Security review';
  const { labels } = await send('/settings/labels', { name: labelName, color: '#852222' });
  const labelId = labels.find((label) => label.name === labelName).id;
  const createIssue = (title, labelIds) => send('/issues', { teamId: team.id, title, priority: 'low', labelIds });
  const example = await createIssue('Review existing access', [labelId]);
  const target = await createIssue('Review new access', []);
  const readIssue = (issue) => send('/issues/' + issue.identifier);
  const api = '/settings/automation-rules';
  const workspace = runtime.base + '/app/settings/workspace';

  await navigate(page, workspace);
  const panel = page.getByRole('region', { name: 'Workflow rules', exact: true });
  await panel.getByRole('button', { name: 'New rule', exact: true }).click();
  const form = panel.getByRole('form', { name: 'Workflow rule' });
  const name = 'Escalate security reviews';
  await form.getByLabel('Rule name').fill(name);
  await form.getByLabel('When this label is added').selectOption(labelId);
  await form.getByLabel('Set priority to').selectOption('urgent');
  assert.equal(await form.getByLabel('Notify Slack').locator('option').count(), 1);
  await form.getByRole('button', { name: 'Preview rule' }).click();
  const preview = form.getByRole('region', { name: 'Preview results' });
  await preview.getByText(example.identifier, { exact: false }).waitFor();
  assert.match(await preview.innerText(), /Low → Urgent/);
  const afterPreview = await readIssue(example);
  assert.equal(afterPreview.version, example.version);
  assert.equal(afterPreview.priority, 'low');
  assert.equal((await send(api)).rules.length, 0);

  await form.getByRole('button', { name: 'Save rule' }).click();
  const record = panel.getByRole('article', { name });
  await record.getByRole('button', { name: 'Run log' }).click();
  await record.getByText('No runs yet.').waitFor();
  await navigate(page, runtime.base + '/app/issues/' + target.identifier);
  await page.getByRole('button', { name: /^Labels(?: · \d+)?$/ }).click();
  const picker = page.getByRole('form', { name: 'Apply issue labels' });
  await picker.getByLabel(labelName, { exact: true }).check();
  await picker.getByRole('button', { name: 'Save labels' }).click();
  await picker.waitFor({ state: 'hidden' });
  for (let tick = 0; tick < 2; tick++) {
    const response = await runtime.req('/cdn-cgi/local/scheduled?cron=' + encodeURIComponent('* * * * *'));
    assert.equal(response.status, 200);
    await response.text();
  }
  await expect(page.getByRole('combobox', { name: 'Issue priority', exact: true })).toHaveValue('urgent', {
    timeout: 20000,
  });
  const updated = await readIssue(target);
  assert.equal(updated.priority, 'urgent');
  const acts = updated.activity.filter((row) => row.nextValue?.automationRuleId);
  assert.equal(acts.length, 1);
  assert.equal(acts[0].previousValue.priority, 'low');
  assert.equal(acts[0].nextValue.priority, 'urgent');
  assert.equal((await readIssue(example)).version, example.version);

  await navigate(page, workspace);
  await record.getByRole('button', { name: 'Run log' }).click();
  const entries = record.getByRole('region', { name: 'Run log' }).getByRole('listitem');
  await entries.getByText('Low → Urgent', { exact: true }).waitFor();
  assert.equal(await entries.count(), 1);
  assert.ok((await entries.innerText()).includes(target.identifier));
  assert.match(await entries.innerText(), /succeeded/);
}

const runtime = createUiRuntime();
let browser;
try {
  runtime.initialize();
  runtime.start();
  await runtime.ready();
  const { cookie } = await signIn(runtime);
  browser = await chromium.launch({ headless: true });
  const page = await openAuthenticatedPage(browser, cookie, runtime.base);
  const response = await runtime.req('/api/settings/administration', { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const { teams } = await response.json();
  await exerciseWorkflowRules({ page, runtime, cookie, team: teams[0] });
  console.log(
    'AUTO-002 passed: preview preserved the issue and one label addition produced one priority change and one logged run.',
  );
} finally {
  await browser?.close();
  await runtime.stop();
}
