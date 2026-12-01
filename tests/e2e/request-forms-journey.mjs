import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { beforePrivateNavigation } from './collaboration-navigation.mjs';
import { withOperatorClient } from './operator-request.mjs';

export async function requestFormsJourney({ page, browser, runtime }) {
  const { base, sql } = runtime;
  const api = (path, method = 'GET', data) => withOperatorClient(page.context(), async client => {
    const response = await client.fetch(base + '/api' + path, {
      method, headers: { Origin: base }, ...(data === undefined ? {} : { data }),
    });
    assert(response.ok(), method + ' ' + path + ' ' + response.status());
    return response.json();
  });
  const go = async (target, path) => {
    await beforePrivateNavigation(target, base + path);
    await target.goto(base + path);
  };
  const team = (await api('/options')).teams[0];
  const settings = '/app/settings/teams/' + team.id + '/automation';
  await go(page, settings);
  const library = page.getByRole('region', { name: 'Request forms', exact: true });
  await library.getByRole('button', { name: 'New request form', exact: true }).click();
  const editor = library.getByRole('form', { name: 'Edit request form', exact: true });
  await editor.getByLabel('Form name', { exact: true }).fill('Checkout bug report');
  await editor.getByLabel('Form help text', { exact: true }).fill('Tell us about the bug.');
  await editor.getByLabel('Description template', { exact: true }).fill('## Steps to reproduce');
  await editor.getByRole('button', { name: 'Add field', exact: true }).click();
  const field = editor.getByRole('group', { name: 'Field 1', exact: true });
  await field.getByLabel('Field label', { exact: true }).fill('Severity');
  await field.getByLabel('Field help text', { exact: true }).fill('How much work is blocked?');
  await field.getByLabel('Required field', { exact: true }).check();
  await editor.getByLabel('Published', { exact: true }).check();
  await editor.getByRole('button', { name: 'Save request form', exact: true }).click();
  const edit = library.getByRole('button', { name: 'Edit Checkout bug report', exact: true });
  await expect(edit).toBeVisible();
  await page.reload();
  await edit.click();
  await editor.getByLabel('Form help text', { exact: true }).fill('Tell us what happened at checkout.');
  await editor.getByRole('button', { name: 'Save request form', exact: true }).click();
  await expect(editor).toBeHidden();

  const email = 'checkout-requester@admin-runtime.test';
  await api('/settings/operators/invite', 'POST', { email, displayName: 'Checkout requester', role: 'guest', teamIds: [team.id] });
  const invite = sql("SELECT json_extract(message,'$.text') AS text FROM rer_mail_development_outbox WHERE json_extract(message,'$.to[0]')='checkout-requester@admin-runtime.test' ORDER BY sequence DESC LIMIT 1")[0];
  const guest = await browser.newContext({ viewport: page.viewportSize() });
  let issue;
  try {
    const requester = await guest.newPage();
    await requester.goto(invite.text.match(/https?:\/\/[^\s]+/)[0]);
    await requester.getByRole('button', { name: 'Confirm', exact: true }).click();
    await requester.waitForURL(base + '/app');
    await go(requester, '/app/new-issue');
    const intake = requester.locator('.new-issue-form');
    await intake.getByRole('radio', { name: /^Intake/ }).check();
    await intake.getByLabel(/^Team/).selectOption(team.id);
    await intake.getByRole('combobox', { name: 'Request form', exact: true }).selectOption({ label: 'Checkout bug report' });
    await expect(intake.getByText('Tell us what happened at checkout.', { exact: true })).toBeVisible();
    await expect(intake.getByLabel('Description', { exact: true })).toHaveValue('## Steps to reproduce');
    const severity = intake.getByRole('textbox', { name: 'Severity', exact: true });
    await expect(severity).toHaveAccessibleDescription('How much work is blocked?');
    await intake.getByLabel(/^Title/).fill('Guest checkout stuck after payment');
    const submit = intake.getByRole('button', { name: 'Create intake', exact: true });
    await submit.click();
    assert.equal(await severity.evaluate(input => input.validity.valueMissing), true);
    await severity.fill('Payment cannot complete');
    await intake.getByLabel('Description', { exact: true }).fill('');
    await beforePrivateNavigation(requester, requester.url());
    await requester.reload();
    await expect(intake.getByLabel(/^Title/)).toHaveValue('Guest checkout stuck after payment');
    await expect(severity).toHaveValue('Payment cannot complete');
    await expect(intake.getByLabel('Description', { exact: true })).toHaveValue('');
    const submitted = requester.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/intake' && response.request().method() === 'POST');
    await submit.click();
    const response = await submitted;
    assert.equal(response.status(), 201);
    issue = await response.json();
    assert.equal(issue.description, '');
    await requester.waitForURL(base + '/app/issues/' + issue.identifier);
  } finally {
    await guest.close();
  }
  await go(page, '/app/current');
  const needsDecision = page.getByRole('region', { name: 'Needs decision', exact: true });
  await needsDecision.locator('#issue-row-' + issue.identifier).click();
  const answers = page.getByRole('region', { name: 'Request form answers', exact: true });
  await expect(answers.getByText('Severity', { exact: true })).toBeVisible();
  await expect(answers.getByText('Payment cannot complete', { exact: true })).toBeVisible();
}
