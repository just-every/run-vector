import assert from 'node:assert/strict';
import { navigate, settleReads, trackRequests } from './collaboration-navigation.mjs';
import { openSavedViewFromPalette } from './core-palette-journey.mjs';
import { inviteReader, readerApi } from './role-reader-support.mjs';
import { resetInvitationConfirmationBudget } from './core-confirmation-budget.mjs';
import { readLocalD1 } from './local-d1-read.mjs';

export async function projectViewJourney({ page, context, base, state, record }) {
  resetInvitationConfirmationBudget(state);
  await navigate(page, base + '/app');
  const owner = readerApi(page, base);
  const sql = query => readLocalD1(state, query);
  const marker = 'synthetic-vector-project-view-' + Date.now();
  const readers = [];
  const invite = async type => {
    const name = marker + '-' + type;
    const person = await inviteReader({
      owner: page, browser: context.browser(), runtime: { base, state, sql },
      email: name + '@vector.test', name, role: 'member',
    });
    readers.push(person);
    trackRequests(person.page);
    assert.equal((await person.api('/session')).role, 'member');
    return person;
  };
  try {
    const author = await invite('author');
    await navigate(author.page, base + '/');
    const reader = await invite('reader');
    await reader.api('/preferences/projects', 'PUT', { filters: { lead: reader.id, health: 'unknown' } });
    const { teams } = await owner('/settings/administration');
    const publicTeam = teams.find(team => !team.isPrivate && !team.archivedAt);
    const privateName = marker + '-private-team';
    const prefix = 'PV' + marker.slice(-6).replace(/\d/g, digit => String.fromCharCode(65 + Number(digit)));
    const privateTeam = (await owner('/settings/teams', 'POST', {
      name: privateName, identifierPrefix: prefix, isPrivate: true,
    })).teams.find(team => team.name === privateName);
    for (const person of readers)
      await owner(`/settings/teams/${privateTeam.id}/members/${person.id}`, 'PUT', { role: 'member' });

    const createProject = async (suffix, lead, team, targetDate) => {
      const name = marker + '-' + suffix;
      const created = await owner('/settings/projects', 'POST', { name, leadOperatorId: lead.id, targetDate });
      const project = created.projects.find(project => project.name === name);
      await owner('/settings/projects/' + project.id, 'PATCH', { lifecycle: 'active' });
      await owner('/issues', 'POST', { title: name + ' task', teamId: team.id, projectId: project.id }, 201);
      return project;
    };
    const publicMatch = await createProject('public-match', author, publicTeam, '2020-01-01');
    const privateMatch = await createProject('private-match', author, privateTeam, '2020-01-01');
    await createProject('wrong-lead', reader, publicTeam, '2020-01-01');
    await createProject('wrong-health', author, publicTeam);

    await navigate(author.page, base + '/app/projects');
    await author.page.getByLabel('Filter project lead', { exact: true }).selectOption(author.id);
    await author.page.getByLabel('Health', { exact: true }).selectOption('at-risk');
    await author.page.getByRole('button', { name: 'Save view', exact: true }).click();
    await author.page.getByRole('textbox', { name: 'View name', exact: true }).fill(marker + ' portfolio');
    await author.page.getByRole('checkbox', { name: 'Shared with workspace', exact: true }).check();
    const created = author.page.waitForResponse(response =>
      response.url() === base + '/api/views' && response.request().method() === 'POST');
    await author.page.getByRole('button', { name: 'Create view', exact: true }).click();
    const receipt = await created;
    assert.equal(receipt.status(), 201);
    const view = await receipt.json();
    assert.equal(view.surface, 'projects');
    assert.equal(view.ownerOperatorId, author.id);
    assert.equal(view.isShared, true);
    assert.equal(view.query.lead, author.id);
    assert.equal(view.query.health, 'at-risk');
    await author.page.waitForURL(base + '/app/views/' + view.id);
    await navigate(author.page, base + '/');

    const checkRows = async expected => {
      await settleReads(reader.page);
      assert.equal(await reader.page.getByLabel('Filter project lead', { exact: true }).inputValue(), author.id);
      assert.equal(await reader.page.getByLabel('Health', { exact: true }).inputValue(), 'at-risk');
      const rows = reader.page.getByRole('region', { name: 'Projects', exact: true }).getByRole('link');
      assert.deepEqual((await rows.evaluateAll(links => links.map(link => link.getAttribute('href')))).sort(),
        expected.map(project => '/app/projects/' + project.id).sort());
      assert.deepEqual(await reader.api('/views/' + view.id), view);
    };
    await openSavedViewFromPalette(reader.page, base, view);
    await checkRows([publicMatch, privateMatch]);
    await owner(`/settings/teams/${privateTeam.id}/members/${reader.id}`, 'DELETE');
    await reader.page.getByRole('link', { name: 'Open ' + privateMatch.name, exact: true }).waitFor({ state: 'detached' });
    await checkRows([publicMatch]);
    await navigate(reader.page, base + '/app');
    await reader.page.setViewportSize({ width: 390, height: 844 });
    await openSavedViewFromPalette(reader.page, base, view);
    await checkRows([publicMatch]);
    for (const person of readers) assert.deepEqual(person.errors, []);
    record('VIEW-009', 'Second Member opens the shared project view from the palette at desktop and mobile widths, with stored lead and health and current private-team access.');
  } finally {
    for (const person of readers) await person.context.close();
  }
}
