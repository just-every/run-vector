import assert from 'node:assert/strict';
import { beforePrivateNavigation, settleReads } from './collaboration-navigation.mjs';
import {
  boardApi, boardFixture, boardColumn, boardSnapshot, cardSelector,
  chooseSourceColumn, moveBoardCard, openBoard, ordinaryCategories, priorities,
  readyBoard, rejectStaleBoardMove, openCardMove,
} from './core-board-support.mjs';

export async function boardJourney(page, context, base, record, capture) {
  const api = boardApi(context, base);
  const fixture = await boardFixture(api);
  const { marker, team, empty, statuses, status, review, mover, intake, duplicate, completed } = fixture;
  const shot = async (name, width) => { if (capture) await capture(page, name, width); };
  await api('/preferences/board', 'DELETE');

  const priorityQuery = { q: marker + ' priority', team: team.id, sort: 'priority' };
  const priorityList = await api('/issues?' + new URLSearchParams(priorityQuery));
  assert.equal(priorityList.pageSize, 50, 'Ordinary list requests default to 50');
  assert.deepEqual(priorityList.issues.map(row => row.priority), [...priorities, 'none']);
  assert.equal(priorityList.issues.find(row => row.identifier === fixture.omitted.identifier).priority, 'none');
  for (const original of fixture.priorityIssues) {
    assert.equal(priorityList.issues.find(row => row.identifier === original.identifier).priority, original.priority);
  }
  const invalidSize = await context.request.get(base + '/api/issues?pageSize=51');
  assert.equal(invalidSize.status(), 400, 'Only the bounded public page sizes are accepted');

  await page.setViewportSize({ width: 1440, height: 1000 });
  await openBoard(page, base, { q: marker });
  await page.waitForFunction(() => document.querySelector('.board-column') && new URLSearchParams(document.querySelector('main[data-list-query]').dataset.listQuery).get('team') !== 'all');
  const metadata = await api('/metadata');
  const preferred = metadata.teams.find(team => !team.archivedAt && team.issueCount > 0 && team.members.some(member => member.operatorId === metadata.viewer.id)) ??
    metadata.teams.find(team => !team.archivedAt && team.issueCount > 0) ??
    metadata.teams.find(team => !team.archivedAt && team.members.some(member => member.operatorId === metadata.viewer.id)) ?? metadata.teams.find(team => !team.archivedAt);
  assert.equal(await page.getByLabel('Team', { exact: true }).inputValue(), preferred.id);
  assert((await page.locator('.board-column').count()) > 0, 'The default team opens its workflow board');
  const choices = await page.getByLabel('Team', { exact: true }).locator('option').evaluateAll(nodes => nodes.map(node => node.value));
  assert(choices.includes(team.id) && choices.includes(empty.id));
  // A first-time Board resolves its default team without persisting a choice.
  // Moving a loaded card must not depend on re-reading team resources.
  const defaultStatuses = (await api('/options')).statuses.filter(row => row.teamId === preferred.id);
  const defaultTitle = 'Default-team refresh ' + Date.now();
  const defaultMover = await api('/issues', 'POST', {
    teamId: preferred.id, title: defaultTitle,
    statusId: defaultStatuses.find(row => row.category === 'backlog').id,
  });
  await page.getByLabel('Title or identifier', { exact: true }).fill(defaultTitle);
  await readyBoard(page, { q: defaultTitle, team: preferred.id });
  await page.locator('#issue-row-' + defaultMover.identifier).waitFor();
  const loadedCards = await page.locator('.board-card').count();
  const loadedColumns = await page.locator('.board-column').count();
  for (const [index, path] of ['/api/options', '/api/metadata'].entries()) {
    let teamReads = 0;
    const failTeamRead = route => {
      ++teamReads;
      return route.fulfill({ status: 500, contentType: 'application/json',
        body: JSON.stringify({ error: 'unavailable' }) });
    };
    await page.route('**' + path, failTeamRead);
    try {
      const destination = defaultStatuses.find(row => row.category === (index ? 'backlog' : 'started'));
      const beforeMove = await api('/issues/' + defaultMover.identifier);
      await openCardMove(page, defaultMover);
      const [saved] = await Promise.all([
        page.waitForResponse(response => response.url() === base + '/api/issues/' + defaultMover.identifier && response.request().method() === 'PATCH'),
        cardSelector(page, defaultMover).selectOption(destination.id),
      ]);
      assert.equal(saved.status(), 200);
      await boardColumn(page, destination).locator('#issue-row-' + defaultMover.identifier).waitFor();
      const persisted = await api('/issues/' + defaultMover.identifier);
      assert.equal(persisted.status.id, destination.id);
      assert.equal(persisted.version, beforeMove.version + 1);
      await readyBoard(page, { team: preferred.id });
      assert.equal(await page.locator('.board-card').count(), loadedCards, 'A Move keeps every loaded card');
      assert.equal(await page.locator('.board-column').count(), loadedColumns, 'A Move keeps every workflow column');
      assert.equal(await page.getByRole('alert').filter({ hasText: 'Could not refresh issues.' }).count(), 0);
      assert(await page.getByRole('button', { name: 'Undo', exact: true }).isVisible());
      assert.equal(teamReads, 0, 'A resolved default team needs no read during a Move');
    } finally {
      await page.unroute('**' + path, failTeamRead);
    }
    await readyBoard(page, { team: preferred.id });
    assert.equal(await page.locator('.board-card').count(), loadedCards, 'Recovery keeps the loaded Board');
  }
  await page.getByLabel('Title or identifier', { exact: true }).fill(marker);
  await readyBoard(page, { q: marker, team: preferred.id });
  await shot('board-choose-team', 1440);
  await page.getByLabel('Team', { exact: true }).selectOption(team.id);
  await readyBoard(page, { team: team.id, pageSize: 100, grouping: 'status' });
  await openBoard(page, base, { q: marker });
  await readyBoard(page, { team: team.id, pageSize: 100, grouping: 'status' });
  assert.equal(await page.getByLabel('Team', { exact: true }).inputValue(), team.id, 'Reopening Board restores the last selected team');
  const first = await boardSnapshot(page, api, statuses);
  assert.equal(first.total, fixture.issues.length);
  assert(first.total > first.pageSize, 'Public fixture reaches beyond the first 100 cards');
  assert.equal(first.issues.length, 100);
  assert(!first.issues.some(row => row.identifier === completed.identifier));
  assert.equal(first.statusCounts.find(row => row.key === status('completed').id)?.count ?? 0, 0);
  assert.equal(await boardColumn(page, review).locator('.board-card').count(), 0, 'An authored empty status remains a column');
  await shot('board-workflow-empty-status', 1440);
  await page.getByRole('navigation', { name: 'Issue pages', exact: true }).getByRole('button', { name: 'Next', exact: true }).click();
  await readyBoard(page, { offset: 100 });
  const second = await boardSnapshot(page, api, statuses);
  assert.equal(second.total, first.total);
  assert.equal(second.issues.length, first.total - first.pageSize);
  assert.deepEqual(new Set([...first.issues, ...second.issues].map(row => row.identifier)), new Set(fixture.issues.map(row => row.identifier)));
  assert.equal(await page.getByRole('navigation', { name: 'Issue pages', exact: true }).getByRole('button', { name: 'Next', exact: true }).count(), 0);
  await shot('board-page-beyond-100', 1440);
  await page.getByRole('navigation', { name: 'Issue pages', exact: true }).getByRole('button', { name: 'Previous', exact: true }).click();
  await readyBoard(page, { offset: 0 });
  await checkSwimlaneCounts(page, first, status('backlog'));

  // The team control shares the filter reducer, including its status reset.
  for (const control of ['Team']) {
    await page.getByLabel('Status', { exact: true }).selectOption(status('backlog').id);
    await readyBoard(page, { status: status('backlog').id });
    await page.getByLabel(control, { exact: true }).selectOption(empty.id);
    await readyBoard(page, { team: empty.id, status: 'all', offset: 0 });
    assert.equal(await page.getByLabel('Status', { exact: true }).inputValue(), 'all');
    const emptyStatuses = (await api('/options')).statuses.filter(row => row.teamId === empty.id).sort((a, b) => a.position - b.position);
    const emptyPage = await boardSnapshot(page, api, emptyStatuses);
    assert.equal(emptyPage.total, 0);
    assert.equal(await page.locator('.board-card').count(), 0);
    await shot('board-empty-team-' + control.toLowerCase().replace(' ', '-'), 1440);
    await page.getByLabel(control, { exact: true }).selectOption(team.id);
    await readyBoard(page, { team: team.id, status: 'all' });
    assert.equal((await boardSnapshot(page, api, statuses)).total, fixture.issues.length);
  }
  await shot('board-team-switch-restored', 1440);
  await page.getByLabel('Title or identifier', { exact: true }).fill(priorityQuery.q);
  await readyBoard(page, { q: priorityQuery.q });
  await page.getByLabel('Sort', { exact: true }).selectOption('priority');
  await readyBoard(page, priorityQuery);
  const sorted = await boardSnapshot(page, api, statuses);
  assert.deepEqual(sorted.issues.map(row => row.priority), [...priorities, 'none']);
  assert.deepEqual(await boardColumn(page, status('backlog')).locator('.board-card-open small:first-child').allTextContents(), sorted.issues.map(row => row.identifier));
  record('ISSUE-003', 'The public create API persists all five explicit priorities and omitted priority as none; ordinary-list and rendered-board priority sort place urgent, high, medium, low, then both No priority issues.');

  await page.getByLabel('Title or identifier', { exact: true }).fill(marker + ' route');
  await readyBoard(page, { q: marker + ' route' });
  const routePage = await boardSnapshot(page, api, statuses);
  assert.equal(routePage.total, 3);
  const legalTargets = statuses.filter(row => ordinaryCategories.has(row.category)).map(row => row.id);
  assert.deepEqual(await cardSelector(page, mover).locator('option').evaluateAll(nodes => nodes.map(node => node.value)), legalTargets);
  for (const decisionIssue of [intake, duplicate]) {
    assert.equal(await cardSelector(page, decisionIssue).count(), 0, 'Intake and duplicate cards cannot perform ordinary transitions');
    const decision = page.getByRole('button', { name: 'Review decision for ' + decisionIssue.identifier, exact: true });
    assert(await decision.isVisible());
    await shot('board-' + decisionIssue.status.category + '-decision', 1440);
    await decision.focus();
    await settleReads(page);
    await page.keyboard.press('Enter');
    await page.waitForURL(url => url.pathname === '/app/board/' + decisionIssue.identifier);
    await page.getByRole('heading', { name: decisionIssue.title, exact: true }).waitFor();
    await settleReads(page);
    await page.keyboard.press('Escape');
    await page.waitForURL(url => url.pathname === '/app/board');
    await readyBoard(page, { team: team.id });
  }
  for (const [source, destination] of [
    [mover, status('intake')], [mover, status('duplicate')],
    [intake, status('started')], [duplicate, status('started')],
  ]) {
    const response = await context.request.patch(base + '/api/issues/' + source.identifier, {
      headers: { Origin: base }, data: { expectedVersion: source.version, statusId: destination.id },
    });
    assert.equal(response.status(), 409, 'Decision rules remain enforced at the real mutation door');
    const unchanged = await api('/issues/' + source.identifier);
    assert.equal(unchanged.version, source.version);
    assert.equal(unchanged.status.id, source.status.id);
    assert.equal(unchanged.activity.length, source.activity.length);
  }

  const moves = [];
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    if (width === 390) {
      const picker = page.getByLabel('Board column', { exact: true });
      assert(await picker.isVisible());
      assert.deepEqual(await picker.locator('option').evaluateAll(nodes => nodes.map(node => node.value)), statuses.map(row => row.id));
      for (const decisionIssue of [intake, duplicate]) {
        await chooseSourceColumn(page, decisionIssue, width);
        assert(await page.getByRole('button', { name: 'Review decision for ' + decisionIssue.identifier, exact: true }).isVisible());
        assert.equal(await page.locator('.board-column:visible').count(), 1);
        await shot('board-mobile-' + decisionIssue.status.category + '-decision', width);
      }
    }
    const moved = await moveBoardCard(page, base, api, mover, review, width);
    await shot('board-legal-move-' + width, width);
    const current = await rejectStaleBoardMove(page, base, api, mover, status('backlog'), status(width === 390 ? 'canceled' : 'unstarted'), width);
    assert.notEqual(current.status.id, status('backlog').id);
    assert.equal(current.version, moved.version + 1);
    assert.deepEqual(await cardSelector(page, mover).locator('option').evaluateAll(nodes => nodes.map(node => node.value)), legalTargets);
    await boardSnapshot(page, api, statuses);
    assert(await boardColumn(page, current.status).evaluate(node => node.classList.contains('is-current')));
    await shot('board-stale-recovery-' + width, width);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Board stays within the viewport');
    moves.push({ width, acceptedVersion: moved.version, conflictVersion: current.version, currentStatus: current.status.id });
  }

  // A stale server receipt can also leave the default page: retain rejection,
  // select its actual column, and place focus on the notice's issue action.
  const hidden = await rejectStaleBoardMove(page, base, api, mover, status('unstarted'), status('completed'), 390, true);
  assert.equal(await cardSelector(page, mover).count(), 0);
  assert.equal(await page.locator('#issue-row-' + completed.identifier).count(), 0);
  assert.equal((await boardSnapshot(page, api, statuses)).total, 2);
  await shot('board-stale-completed-hidden', 390);
  await page.getByLabel('Status category', { exact: true }).selectOption('completed');
  await readyBoard(page, { category: 'completed' });
  const explicit = await boardSnapshot(page, api, statuses);
  assert.deepEqual(new Set(explicit.issues.map(row => row.identifier)), new Set([completed.identifier, hidden.identifier]));
  await openCardMove(page, completed);
  await openCardMove(page, hidden);
  assert(await cardSelector(page, completed).isVisible());
  assert(await cardSelector(page, hidden).isVisible());
  await shot('board-completed-explicitly-shown', 390);
  await settleReads(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  record('VIEW-005', '1440/390 browser board uses an explicit team, authored empty columns, matching full-result totals and 100-card paging; card moves are version checked, real stale409s preserve the server issue and restore destination focus/column, including a hidden completed receipt; decision cards open detail and completed work appears only when requested.');
  await assigneeSwimlanesJourney(page, base, api, fixture, record, shot);
  return { moves, total: first.total, omittedPriority: fixture.omitted.identifier, hiddenVersion: hidden.version };
}

async function assigneeSwimlanesJourney(page, base, api, { marker, team, status, review }, record, shot) {
  const options = await api('/options');
  const assignee = options.operators[0];
  assert(assignee);
  const backlog = status('backlog');
  const q = marker + ' swimlane';
  const issue = await api('/issues', 'POST', { teamId: team.id, statusId: backlog.id, title: q });
  const swimlanes = page.getByRole('combobox', { name: 'Swimlanes', exact: true });
  await openBoard(page, base, { q, team: team.id });
  await swimlanes.selectOption('assignee');
  await readyBoard(page, { boardSwimlanes: 'assignee' });
  await page.getByRole('button', { name: 'Save view', exact: true }).click();
  await page.getByRole('textbox', { name: 'View name', exact: true }).fill(q);
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === base + '/api/views' && r.request().method() === 'POST'),
    page.getByRole('button', { name: 'Create view', exact: true }).click(),
  ]);
  assert.equal(response.status(), 201);
  const view = await response.json();
  const viewUrl = base + '/app/views/' + view.id;
  await page.waitForURL(viewUrl);
  await readyBoard(page, { q, team: team.id, boardSwimlanes: 'assignee' });
  await beforePrivateNavigation(page, viewUrl);
  await page.reload();
  await readyBoard(page, { q, team: team.id, boardSwimlanes: 'assignee' });
  assert.equal(await swimlanes.inputValue(), 'assignee');
  assert.equal((await api('/views/' + view.id)).query.boardSwimlanes, 'assignee');

  const lane = name => page.getByRole('region', { name: name + ' lane', exact: true });
  const card = '#issue-row-' + issue.identifier;
  const source = boardColumn(lane('Unassigned'), backlog).locator('.board-card[draggable="true"]').filter({ has: page.locator(card) });
  const destination = boardColumn(lane(assignee.name), review);
  assert.equal(await destination.locator('.board-card').count(), 0);
  const issueUrl = base + '/api/issues/' + issue.identifier;
  const [move] = await Promise.all([
    page.waitForResponse(r => r.url() === issueUrl && r.request().method() === 'PATCH'),
    source.dragTo(destination, { sourcePosition: { x: 5, y: 15 }, steps: 12 }),
  ]);
  assert.equal(move.status(), 200);
  assert.deepEqual(move.request().postDataJSON(), {
    expectedVersion: issue.version, statusId: review.id, assigneeOperatorId: assignee.id,
  });
  await destination.locator(card).waitFor();
  assert.equal(await boardColumn(lane('Unassigned'), backlog).locator(card).count(), 0);
  const moved = await api('/issues/' + issue.identifier);
  assert.equal(moved.version, issue.version + 1);
  assert.equal(moved.status.id, review.id);
  assert.equal(moved.assignee.id, assignee.id);
  assert.equal(moved.activity.length, issue.activity.length + 1);
  await shot('board-assignee-swimlanes', 1440);
  await destination.locator(card).click();
  await page.waitForURL(viewUrl + '/' + issue.identifier);
  await page.getByText('History', { exact: true }).click();
  const activity = page.locator('.issue-history .activity-list li').filter({
    has: page.getByText(`Status: ${backlog.name} → ${review.name}`, { exact: true }),
  });
  await activity.getByText(`Assignee: Unassigned → ${assignee.name}`, { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.waitForURL(viewUrl);
  await readyBoard(page, { boardSwimlanes: 'assignee' });

  await page.setViewportSize({ width: 390, height: 844 });
  await chooseSourceColumn(page, moved, 390);
  await openCardMove(page, moved);
  const assigneeControl = page.getByRole('combobox', { name: 'Assignee for ' + issue.identifier, exact: true });
  await assigneeControl.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  const unassigned = boardColumn(lane('Unassigned'), review);
  await unassigned.locator(card).waitFor();
  await unassigned.getByRole('combobox', { name: 'Assignee for ' + issue.identifier, exact: true }).evaluate(node => {
    if (node !== document.activeElement) throw new Error('Focus should follow the card to its new lane');
  });
  const returned = await api('/issues/' + issue.identifier);
  assert.equal(returned.assignee, null);
  assert.equal(returned.status.id, review.id);
  assert.equal(returned.version, moved.version + 1);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.setViewportSize({ width: 1440, height: 1000 });
  record('VIEW-008', 'The browser reloads a saved assignee board, drags an unassigned card to an empty assignee and status cell in one version-checked edit, finds both changes in the same activity entry, and unassigns the card by keyboard at 390px.');
}

async function checkSwimlaneCounts(page, first, backlog) {
  const swimlanes = page.getByRole('combobox', { name: 'Swimlanes', exact: true });
  assert.equal(await swimlanes.inputValue(), 'none');
  await swimlanes.selectOption('assignee');
  await readyBoard(page, { boardSwimlanes: 'assignee' });
  const total = first.statusCounts.find(row => row.key === backlog.id).count;
  const shown = first.issues.filter(row => row.status.id === backlog.id).length;
  assert(shown < total);
  const totals = page.getByRole('group', { name: 'Workflow totals', exact: true });
  await totals.getByText(`${backlog.name} (${total})`, { exact: true }).waitFor();
  await totals.getByText(`Showing ${shown} of ${total}`, { exact: true }).waitFor();
  const lane = page.getByRole('region', { name: 'Unassigned lane', exact: true });
  const laneColumn = boardColumn(lane, backlog);
  assert.equal(Number(await laneColumn.locator('h3 > span').innerText()), await laneColumn.locator('.board-card').count());
  await page.setViewportSize({ width: 390, height: 844 });
  const picker = page.getByRole('combobox', { name: 'Board column', exact: true });
  const backlogOption = picker.locator(`option[value="${backlog.id}"]`);
  assert.deepEqual((await backlogOption.textContent()).match(/\d+/g).map(Number), [shown, total]);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await swimlanes.selectOption('none');
  await page.waitForFunction(() => !document.querySelector('.board-swimlanes'));
  await readyBoard(page);
}
