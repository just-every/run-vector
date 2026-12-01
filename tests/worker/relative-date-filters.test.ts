import { afterEach, expect, it, vi } from 'vitest';
import type { IssueListData } from '../../src/core/features/issues/list-schema';
import type { SavedView } from '../../src/core/features/views/schema';
import { setupAdministration } from './administration-fixture';

afterEach(() => vi.useRealTimers());

it('[SEARCH-004] Saved date filters recalculate issue membership as the workspace calendar advances', async () => {
  const f = await setupAdministration();
  await f.mutate('/settings', 'PATCH', { timezone: 'America/Los_Angeles' });
  vi.useFakeTimers({ toFake: ['Date'] });
  const at = (instant: string) => vi.setSystemTime(new Date(instant));
  const create = (dueDate: string | null, priority = 'high') => f.create({ dueDate, priority });

  at('2026-03-02T07:59:59.999Z'); // March 1, just before the seven-date window.
  const older = await create('2026-03-12');
  at('2026-03-02T08:00:00.000Z'); // March 2, exactly at the start of the window.
  const boundary = await create('2026-03-13');
  at('2026-03-08T09:59:59.999Z');
  const recent = await create('2026-03-19');
  await create('2026-03-12', 'low');
  const later = await create('2026-03-20');
  const undated = await create(null);

  async function json<T>(response: Response, status = 200): Promise<T> {
    expect(response.status, await response.clone().text()).toBe(status);
    return response.json() as Promise<T>;
  }
  const save = async (name: string, expression: string) =>
    json<SavedView>(await f.call('/views', 'POST', { name, query: { expression } }), 201);
  const reopen = async (view: SavedView) => {
    const saved = await json<SavedView>(await f.call('/views/' + view.id));
    expect(saved.query).toEqual(view.query);
    // The saved view page uses the stored query for its issue request.
    return json<IssueListData>(await f.call('/issues?' + new URLSearchParams({
      expression: saved.query.expression,
    })));
  };
  const ids = (page: IssueListData) => page.issues.map(issue => issue.id).sort();
  const read = async (expression: string) => json<IssueListData>(
    await f.call('/issues?' + new URLSearchParams({ expression })),
  );

  at('2026-03-09T06:59:59.999Z'); // Still Sunday locally after the DST change.
  const dueView = await save('Due next week', 'priority=high AND due before next Friday');
  const recentView = await save('Recently updated', 'priority=high AND updated in the last 7 days');
  expect(ids(await reopen(dueView))).toEqual([older.id]);
  const initial = await reopen(recentView);
  expect(ids(initial)).toEqual([boundary.id, recent.id, later.id, undated.id].sort());

  at('2026-03-09T07:00:00.000Z'); // Monday 00:00 Pacific.
  expect(ids(await reopen(dueView))).toEqual([older.id, boundary.id, recent.id].sort());
  const next = await reopen(recentView);
  expect(ids(next)).toEqual([recent.id, later.id, undated.id].sort());
  expect(ids(await read('priority=high AND NOT (due before next Friday OR updated in the last 1 day)')))
    .toEqual([later.id, undated.id].sort());
  expect((await f.call('/issues?' + new URLSearchParams({
    expression: recentView.query.expression,
    offset: '50',
    revision: initial.revision,
  }))).status).toBe(409);
  for (const expression of ['due before next Funday', 'updated in the last 0 days', 'updated in the last 366 days', 'updated in the last 1.5 days']) {
    expect((await f.call('/issues?' + new URLSearchParams({ expression }))).status).toBe(400);
    expect((await f.call('/views', 'POST', { name: 'Invalid date', query: { expression } })).status).toBe(400);
  }
});
