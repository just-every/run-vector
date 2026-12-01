import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { confirmLink, readDevelopmentLink } from './outbox-session.mjs';
import { withOperatorClient } from './operator-request.mjs';
import { openAuthenticatedPage, signIn } from './ui-runtime-auth.mjs';
import { createUiRuntime } from './ui-runtime-support.mjs';

const directory = await mkdtemp(join(tmpdir(), 'vector-project-updates-'));
process.env.VECTOR_CHANNEL_EDGE = join(directory, 'provider.jsonl');
const runtime = createUiRuntime();
let browser;
try {
  runtime.initialize();
  runtime.start();
  await runtime.ready();
  const { cookie } = await signIn(runtime);
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  browser = await chromium.launch({ headless: true, executablePath,
    args: ['--use-mock-keychain', '--password-store=basic', ...(executablePath ? ['--no-sandbox'] : [])] });
  const author = await openAuthenticatedPage(browser, cookie, runtime.base);
  const api = (page, path, method = 'GET', data) => withOperatorClient(page.context(), async client => {
    const response = await client.fetch(runtime.base + '/api' + path, { method, headers: { Origin: runtime.base }, data });
    assert.ok(response.ok(), `${method} ${path} returned ${response.status()}`);
    return response.json();
  });

  const { viewer, teams } = await api(author, '/settings/administration');
  const team = teams.find(t => !t.archivedAt && !t.isPrivate);
  const name = 'Project status delivery';
  const { projects } = await api(author, '/settings/projects', 'POST', {
    name, leadOperatorId: viewer.id, targetDate: '2099-01-10',
  });
  const project = projects.find(p => p.name === name);
  const projectPath = '/app/projects/' + project.id;
  await api(author, '/settings/projects/' + project.id, 'PATCH', { lifecycle: 'active' });
  const { milestones } = await api(author, '/settings/projects/' + project.id + '/milestones', 'POST', {
    name: 'Provider review', targetDate: '2025-01-01',
  });
  await api(author, '/issues', 'POST', { title: 'Complete provider review', teamId: team.id, projectId: project.id,
    milestoneId: milestones[0].id, statusId: team.statuses.find(s => s.category === 'unstarted').id });
  const initiative = await api(author, '/initiatives', 'POST', { name: 'Delivery initiative', ownerOperatorId: viewer.id });
  await api(author, '/initiatives/' + initiative.id + '/projects', 'PUT', {
    projectIds: [project.id], expectedVersion: initiative.version,
  });
  const email = 'update-follower@vector.test';
  await api(author, '/settings/operators/invite', 'POST', { email, displayName: 'Delivery follower', role: 'member' });
  const confirmed = await confirmLink(await readDevelopmentLink(runtime.base, author.request, email, runtime.state));
  assert.equal(confirmed.status, 303);
  const follower = await openAuthenticatedPage(browser, confirmed.headers.get('set-cookie').split(';')[0], runtime.base);
  await follower.goto(runtime.base + projectPath);
  await follower.getByRole('button', { name: 'Subscribe to project', exact: true }).click();
  await expect(follower.getByRole('button', { name: 'Unsubscribe from project', exact: true })).toBeEnabled();
  await api(follower, '/subscriptions', 'POST', { subjectType: 'initiative', subjectId: initiative.id });
  await api(author, '/subscriptions', 'POST', { subjectType: 'project', subjectId: project.id });
  await api(author, '/settings/integrations/slack', 'POST', { botToken: 'synthetic-vector-' + crypto.randomUUID() });
  const channel = 'CPROJECTUPDATE';
  await api(author, '/settings/integrations/channels', 'POST', {
    scope: 'project', objectId: project.id, provider: 'slack', channelId: channel,
    channelName: 'project-status-delivery', events: ['project.updated'],
  });

  for (const page of [author, follower]) await page.setViewportSize({ width: 390, height: 844 });
  await author.goto(runtime.base + projectPath);
  const updates = author.getByRole('region', { name: 'Project updates' });
  await updates.getByRole('button', { name: 'Write update' }).click();
  const body = updates.getByLabel('Update (Markdown)');
  await expect(body).toHaveValue(/Computed health.*On track[\s\S]*0 of 1 issues complete[\s\S]*1 added[\s\S]*Provider review/);
  await updates.getByLabel('Posted status').selectOption('at-risk');
  await body.fill((await body.inputValue()) + '\n\n**Provider confirmation is pending.**');
  await updates.getByRole('button', { name: 'Post update', exact: true }).click();
  await expect(updates.getByRole('heading', { name: 'At risk', exact: true })).toBeVisible();
  const articles = updates.locator('article:visible');
  await expect(articles).toHaveCount(1);
  await expect(articles.locator('strong:visible').filter({ hasText: 'Provider confirmation is pending.' })).toBeVisible();
  await expect(articles.locator('time:visible')).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(await author.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await expect(updates.getByText(/Computed health.*On track.*Latest posted status.*At risk/)).toBeVisible();

  await author.goto(runtime.base + '/app/initiatives/' + initiative.id);
  const initiativeProject = author.getByRole('region', { name: 'Nested initiative projects' });
  await expect(initiativeProject.getByRole('link', { name: 'Latest posted status · At risk' })).toHaveAttribute('href',
    new RegExp(projectPath + '#update-'));
  await expect(initiativeProject.getByText(/Computed health · On track/)).toBeVisible();

  await follower.goto(runtime.base + '/app/inbox');
  const notices = page => page.getByRole('button', { name: /Project status delivery.*posted an update on Project/ });
  await expect(notices(follower)).toHaveCount(1, { timeout: 5_000 });
  await author.goto(runtime.base + '/app/inbox');
  const inbox = await api(author, '/notifications');
  assert.equal(inbox.items.filter(item => item.projectId === project.id).length, 0);
  await expect(notices(author)).toHaveCount(0);
  await notices(follower).click();
  await expect(follower).toHaveURL(new RegExp(projectPath + '#update-[0-9A-Z]{26}$'));
  await expect(follower.getByRole('region', { name: 'Project updates' }).getByRole('heading', { name: 'At risk' })).toBeVisible();

  for (let run = 0; run < 2; run++) {
    const tick = await author.request.get(runtime.base + '/cdn-cgi/local/scheduled?cron=' + encodeURIComponent('* * * * *'));
    assert.equal(tick.status(), 200);
    await tick.body();
  }
  const calls = (await readFile(process.env.VECTOR_CHANNEL_EDGE, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
  const posts = calls.filter(call => call.method === 'chat.postMessage' && call.body.channel === channel);
  assert.equal(posts.length, 1);
  assert.match(posts[0].body.text, /Project status delivery · Project update: At risk/);
  assert.ok(posts[0].body.text.includes(projectPath + '#update-'));
  assert.ok(!posts[0].body.text.includes('Provider confirmation'));
} finally {
  await browser?.close();
  await runtime.stop();
  await rm(directory, { recursive: true, force: true });
}
console.log('[PROJ-010] Browser update, initiative roll-up, follower Inbox, author exclusion and one bound Slack delivery passed.');
