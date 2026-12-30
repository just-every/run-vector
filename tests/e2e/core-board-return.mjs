import assert from 'node:assert/strict';
import { navigate, settleReads } from './collaboration-navigation.mjs';
import { readyBoard } from './core-board-support.mjs';

// Delay real requests; never replace what the server answers.
async function holdRequests(page, method, path) {
  let open;
  const gate = new Promise(resolve => { open = resolve; });
  const matches = url => url.pathname === path;
  const hold = async route => {
    if (route.request().method() === method) await gate;
    await route.fallback();
  };
  await page.route(matches, hold);
  return async () => { open(); await page.unroute(matches, hold); };
}
// Without its list reads the board still shows the rows from before a move.
const holdListReads = page => holdRequests(page, 'GET', '/api/issues');

// A card moved on its own page is focused in its new column when the reader goes back to the board.
export async function boardReturnJourney(page, base, api, team, shot) {
  const [backlog, started] = ['backlog', 'started'].map(category => team.statuses.find(status => status.category === category));
  const create = title => api('/issues', 'POST', { teamId: team.id, title, statusId: backlog.id });
  const picker = page.getByLabel('Board column', { exact: true });
  const card = issue => page.locator('#issue-row-' + issue.identifier);
  const isFocused = issue => page.evaluate(id => document.activeElement?.id === id, 'issue-row-' + issue.identifier);
  const show = width => page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
  const open = async issue => {
    if (page.viewportSize().width < 800) await picker.selectOption(backlog.id);
    await card(issue).click();
    await page.waitForURL(url => url.pathname.endsWith('/' + issue.identifier));
  };
  const start = () => page.getByRole('region', { name: 'Issue properties' }).getByLabel('Issue status', { exact: true }).selectOption(started.id);
  const move = async issue => {
    await open(issue);
    const [saved] = await Promise.all([
      page.waitForResponse(response => response.url() === base + '/api/issues/' + issue.identifier && response.request().method() === 'PATCH'),
      start(),
    ]);
    assert.equal(saved.status(), 200);
  };
  const back = async issue => {
    await page.locator('.direct-issue-page .issue-back-to-list').click();
    await page.waitForURL(url => !url.pathname.endsWith('/' + issue.identifier));
  };
  const focusedIn = (issue, status) => page.waitForFunction(({ id, column }) => {
    const focused = document.activeElement;
    return focused?.id === id && focused.closest('.board-column')?.getAttribute('aria-label') === column && focused.checkVisibility();
  }, { id: 'issue-row-' + issue.identifier, column: status.name + ' column' }, { timeout: 10000 });

  await show(390);
  const labels = await create('Check sample labels');
  const [trays, racks] = [await create('Sort sample trays'), await create('Clean sample racks')];
  const view = await api('/views', 'POST', { name: 'Sample trays', layout: 'board',
    query: { team: team.id, sort: 'priority', grouping: 'status', pageSize: 100 } });
  await navigate(page, base + '/app/views/' + view.id);
  await readyBoard(page, { team: team.id, orderView: view.id });
  await move(labels);
  await settleReads(page);
  await back(labels);
  await readyBoard(page, { orderView: view.id });
  assert.equal(await picker.inputValue(), started.id, 'Back shows the column the card moved to');
  await focusedIn(labels, started);
  await shot('board-return-moved-card', 390);

  // A saved view reads its list by itself, so Back can win the race with the refreshed rows.
  for (const [width, issue] of [[390, trays], [1440, racks]]) {
    await show(width);
    const release = await holdListReads(page);
    try {
      await move(issue);
      await back(issue);
      await focusedIn(issue, backlog);
    } finally { await release(); }
    await focusedIn(issue, started);
    await settleReads(page);
    await shot('board-return-before-refresh', width);
  }

  // The regular Board gets its rows with each page move, so Back shows the new column at once.
  const [jars, lids] = [await create('Rinse sample jars'), await create('Replace sample lids')];
  await navigate(page, base + '/app/board?' + new URLSearchParams({ team: team.id }));
  await readyBoard(page, { team: team.id });
  await show(1440);
  await move(jars);
  await back(jars);
  await focusedIn(jars, started);
  await settleReads(page);

  // Back can even win the race with the save.
  await show(390);
  const save = await holdRequests(page, 'PATCH', '/api/issues/' + lids.identifier);
  try {
    await open(lids);
    await Promise.all([page.waitForRequest(request => request.method() === 'PATCH'), start()]);
    await back(lids);
    await focusedIn(lids, backlog);
  } finally { await save(); }
  await focusedIn(lids, started);
  await settleReads(page);

  // A filter that now hides the card ends the return. It does not take focus when the card shows again.
  await show(390);
  const shelves = await create('Label sample shelves');
  const category = page.getByLabel('Status category', { exact: true });
  await category.selectOption('backlog');
  await readyBoard(page, { category: 'backlog' });
  await move(shelves);
  await settleReads(page);
  await back(shelves);
  await readyBoard(page, { category: 'backlog' });
  assert.equal(await card(shelves).count(), 0);
  await category.selectOption('all');
  await readyBoard(page, { category: 'all' });
  await card(shelves).waitFor({ state: 'attached' });
  assert.equal(await isFocused(shelves), false);

  // Leaving the board before the save arrives ends the return too.
  const doors = await create('Check sample doors');
  await page.evaluate(() => window.dispatchEvent(new Event('vector:issues-changed')));
  await card(doors).waitFor({ state: 'attached' });
  const release = await holdRequests(page, 'PATCH', '/api/issues/' + doors.identifier);
  try {
    await open(doors);
    await Promise.all([page.waitForRequest(request => request.method() === 'PATCH'), start()]);
    await back(doors);
    await page.getByRole('navigation', { name: 'Issue list', exact: true }).getByRole('button', { name: 'List', exact: true }).click();
    await page.waitForURL(url => url.pathname === '/app/issues');
  } finally { await release(); }
  await card(doors).waitFor();
  await settleReads(page);
  assert.equal(await isFocused(doors), false);
}
