import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { beforePrivateNavigation } from './collaboration-navigation.mjs';
import { withOperatorClient } from './operator-request.mjs';
import { readDevelopmentLink } from './outbox-session.mjs';

export async function projectRosterJourney({ page, context, memberPage, memberContext, base, api, navigate, capture, member, team, state }) {
  const name = 'Payments roster';
  const lead = (await api('/session')).operatorId;
  const roster = (await api('/settings/projects', 'POST', { name, leadOperatorId: lead })).projects.find(project => project.name === name);
  const other = 'Unrelated roster';
  await api('/settings/projects', 'POST', { name: other, leadOperatorId: lead });
  await api('/settings/teams/' + team.id + '/members/' + member.operatorId, 'PUT', { role: 'member' });
  await api('/issues', 'POST', { title: 'Visible roster project issue', teamId: team.id, projectId: roster.id });

  const projectPage = '/app/projects/' + roster.id;
  const rosterList = current => current.getByRole('list', { name: 'Project members', exact: true });
  const memberPath = '/api/settings/projects/' + roster.id + '/members/' + member.operatorId;
  await navigate(projectPage);
  await page.getByLabel('Member to add').selectOption(member.operatorId);
  const added = page.waitForResponse(response => new URL(response.url()).pathname === memberPath && response.request().method() === 'PUT');
  await page.getByRole('button', { name: 'Add member', exact: true }).click();
  assert.equal((await added).status(), 200);
  const memberName = 'Project lead';
  await expect(rosterList(page)).toContainText(memberName);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await navigate(projectPage);
    await expect(rosterList(page)).toContainText(memberName);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture('PROJ-014', 'project-roster-' + width, page);
  }

  await navigate('/app/projects');
  await expect(page.getByRole('link', { name: 'Open ' + other, exact: true })).toBeVisible();
  const memberFilter = page.getByLabel('Project member', { exact: true });
  async function filterByMember(value) {
    await expect(memberFilter).toBeEnabled();
    const [saved] = await Promise.all([
      page.waitForResponse(response => new URL(response.url()).pathname === '/api/preferences/projects' && response.request().method() === 'PUT'),
      memberFilter.selectOption(value),
    ]);
    assert.equal(saved.status(), 200);
  }
  await filterByMember(member.operatorId);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await navigate('/app/projects');
    await expect(memberFilter).toHaveValue(member.operatorId);
    await expect(page.getByRole('link', { name: 'Open ' + name, exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open ' + other, exact: true })).toHaveCount(0);
    await capture('PROJ-014', 'project-member-filter-' + width, page);
  }
  await filterByMember('all');
  await expect(page.getByRole('link', { name: 'Open ' + other, exact: true })).toBeVisible();

  await beforePrivateNavigation(memberPage, base + projectPage);
  await memberPage.goto(base + projectPage);
  await expect(memberPage.getByText('Following as a project member', { exact: true })).toBeVisible();

  const email = `roster-guest-${Date.now()}@vector.test`;
  await api('/settings/operators/invite', 'POST', { email, displayName: 'Roster guest', role: 'guest', teamIds: [team.id] });
  const link = await readDevelopmentLink(base, context.request, email, state);
  const guestContext = await context.browser().newContext({ extraHTTPHeaders: { Connection: 'close' } });
  let guestId;
  try {
    const guest = await guestContext.newPage();
    await guest.goto(link);
    await guest.getByRole('button', { name: 'Confirm', exact: true }).click();
    await guest.waitForURL(base + '/app');
    await beforePrivateNavigation(guest, base + projectPage);
    await guest.goto(base + projectPage);
    await expect(rosterList(guest)).toContainText(memberName);
    await expect(guest.getByRole('button', { name: 'Add member', exact: true })).toHaveCount(0);
    await expect(guest.getByRole('button', { name: 'Remove ' + memberName + ' from project' })).toHaveCount(0);
    await withOperatorClient(guestContext, async client => {
      const session = await client.get(base + '/api/session');
      assert.equal(session.status(), 200);
      guestId = (await session.json()).operatorId;
      const denied = await client.delete(base + memberPath, { headers: { Origin: base } });
      assert.equal(denied.status(), 403);
    });
  } finally {
    await guestContext.close();
  }

  await memberPage.getByRole('button', { name: 'Remove ' + memberName + ' from project' }).click();
  await expect(memberPage.getByText('No project members', { exact: true })).toBeVisible();
  await expect(memberPage.getByRole('button', { name: 'Subscribe to project', exact: true })).toBeVisible();
  await navigate(projectPage);
  await expect(page.getByText('No project members', { exact: true })).toBeVisible();
  await withOperatorClient(memberContext, async client => {
    const response = await client.get(base + '/api/subscriptions');
    assert.equal(response.status(), 200);
    const { subscriptions } = await response.json();
    assert.ok(!subscriptions.some(row => row.subjectType === 'project' && row.subjectId === roster.id));
  });

  const guestMembership = '/settings/projects/' + roster.id + '/members/' + guestId;
  await api(guestMembership, 'PUT');
  await api('/settings/operators/' + guestId + '/suspend', 'POST', { assignments: 'keep' });
  await navigate('/app/projects');
  await expect(memberFilter.locator('option', { hasText: 'Roster guest (Suspended)' })).toHaveAttribute('value', guestId);
  await filterByMember(guestId);
  await expect(page.getByRole('link', { name: 'Open ' + name, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open ' + other, exact: true })).toHaveCount(0);
  await filterByMember('all');
  await api(guestMembership, 'DELETE');
  await page.setViewportSize({ width: 1440, height: 1000 });
  console.log('[PROJ-014] roster, saved member filter, automatic follow and Guest refusal');
}
