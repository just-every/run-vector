import { expect, it } from 'vitest';
import { contractWith } from '../contract-tags';
import { collaborationFixture } from './collaboration-fixture';
import { tick } from './due-reminders-fixture';
import type { InboxPage } from '../../src/core/features/notifications/schema';
import type { BlockerEtaList } from '../../src/core/features/notification-followups/blocker-eta-schema';

const promisedDate = () => new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);

async function ok<T = unknown>(response: Response) {
  expect(response.status, await response.clone().text()).toBe(200);
  return response.json() as Promise<T>;
}

async function fixture() {
  const f = await collaborationFixture();
  const publicTeam = f.initial.teams.find(team => !team.isPrivate)!;
  const bob = (path: string, method = 'GET', body?: unknown) => f.any(f.bobCookie, path, method, body);
  const cara = (path: string, method = 'GET', body?: unknown) => f.any(f.caraCookie, path, method, body);
  const notices = async (call = bob) => (await ok<InboxPage>(await call('/notifications?limit=50'))).items
    .filter(item => item.eventId.startsWith('blocker-eta-'));
  async function pair(title: string, teamId = publicTeam.id) {
    const blocked = await f.create({ title, teamId, assigneeOperatorId: f.owner });
    const blocker = await f.create({ title: `Blocker for ${title}`, teamId: publicTeam.id, assigneeOperatorId: f.bob });
    const base = '/issues/' + blocked.identifier;
    const blockerPath = '/issues/' + blocker.identifier;
    const path = base + '/blocker-etas';
    async function dependency(method: 'POST' | 'DELETE') {
      const [source, target] = await Promise.all([
        f.data(f.cookie, base), f.data(f.cookie, blockerPath),
      ]);
      await ok(await f.call(base + '/dependencies', method, {
        expectedVersion: source.version,
        relatedIdentifier: blocker.identifier,
        relatedVersion: target.version,
        direction: 'blocked-by',
      }));
    }
    await dependency('POST');
    const ask = async () => ok<BlockerEtaList>(await f.call(path, 'POST', { blocker: blocker.identifier }));
    const promise = (id: string, date: string, call = bob) =>
      call('/notifications/' + id + '/blocker-eta', 'PUT', { promisedDate: date });
    return { blocked, blocker, blockerPath, path, dependency, ask, promise };
  }
  return { ...f, publicTeam, bobId: f.bob, bob, cara, notices, pair };
}

contractWith(it, 'PUSH-006', 'asks the blocking assignee once, accepts their date, and follows up once at workspace midnight', async () => {
  const f = await fixture();
  await ok(await f.call('/settings', 'PATCH', { timezone: 'Pacific/Honolulu' }));
  const pair = await f.pair('Launch checkout');
  expect((await f.cara(pair.path, 'POST', { blocker: pair.blocker.identifier })).status).toBe(409);
  expect(await f.notices()).toHaveLength(0);

  const [first, retry] = await Promise.all([pair.ask(), pair.ask()]);
  expect(first).toEqual(retry);
  const [request] = await f.notices();
  expect(await f.notices()).toHaveLength(1);
  expect(request).toMatchObject({
    id: first.blockers[0].id,
    identifier: pair.blocker.identifier,
    blockerEta: { blockedIdentifier: pair.blocked.identifier, timezone: 'Pacific/Honolulu', promisedDate: null },
  });
  expect(await f.notices(f.cara)).toHaveLength(0);

  const date = promisedDate();
  expect((await pair.promise(request.id, date, f.cara)).status).toBe(404);
  expect((await pair.promise(request.id, '2023-02-29')).status).toBe(400);
  expect((await pair.promise(request.id, '2000-01-01')).status).toBe(400);
  await ok(await pair.promise(request.id, date));
  expect((await f.notices())[0].blockerEta?.promisedDate).toBe(date);
  expect(await ok(await f.call(pair.path))).toMatchObject({ blockers: [{ id: request.id, promisedDate: date, settledAt: null }] });

  const arrival = Date.parse(date + 'T00:00:00-10:00');
  await tick(new Date(arrival - 1).toISOString());
  expect(await f.notices()).toHaveLength(1);
  const due = new Date(arrival).toISOString();
  await Promise.all([tick(due), tick(due)]);
  await tick(new Date(arrival + 60_000).toISOString());
  expect((await f.notices()).filter(item => item.eventId.startsWith('blocker-eta-reminder:')))
    .toMatchObject([{ identifier: pair.blocker.identifier, createdAt: due, readAt: null }]);
  expect((await f.notices()).find(item => item.id === request.id)?.blockerEta).toBeUndefined();
});

contractWith(it, 'PUSH-006', 'withholds the ETA reply and scheduled follow-up after the blocked issue becomes private', async () => {
  const f = await fixture();
  const teamName = 'Checkout planning';
  const teams = await f.mutate('/settings/teams', 'POST', { name: teamName, identifierPrefix: 'ETAPLAN' });
  const team = teams.teams.find(row => row.name === teamName)!;
  const pair = await f.pair('Private launch', team.id);
  const date = promisedDate();
  const id = (await pair.ask()).blockers[0].id!;
  await ok(await pair.promise(id, date));
  await ok(await f.call('/settings/teams/' + team.id + '/privacy', 'PUT', { isPrivate: true }));

  expect((await f.notices()).find(item => item.id === id)?.blockerEta).toBeUndefined();
  expect((await pair.promise(id, date)).status).toBe(404);
  await tick(date + 'T12:00:00.000Z');
  expect((await f.notices()).filter(item => item.eventId.startsWith('blocker-eta-reminder:'))).toHaveLength(0);
  expect(await ok(await f.call(pair.path))).toMatchObject({ blockers: [{ id, promisedDate: date, settledAt: null }] });
  await ok(await f.call(pair.path + '/' + id, 'DELETE'));
  await ok(await f.call('/settings/teams/' + team.id + '/privacy', 'PUT', { isPrivate: false }));
  await tick(date + 'T12:01:00.000Z');
  expect((await f.notices()).filter(item => item.eventId.startsWith('blocker-eta-reminder:'))).toHaveLength(0);
});

contractWith(it, 'PUSH-006', 'stopping the follow-up or clearing the blocker cancels a promised reminder', async () => {
  const f = await fixture();
  const stopped = await f.pair('Stopped follow-up');
  const removed = await f.pair('Removed blocker');
  const resolved = await f.pair('Resolved blocker');
  const date = promisedDate();
  const [stopId, removeId, resolveId] = await Promise.all([stopped, removed, resolved].map(async (pair) => {
    const id = (await pair.ask()).blockers[0].id!;
    await ok(await pair.promise(id, date));
    return id;
  }));

  expect((await f.bob(stopped.path + '/' + stopId, 'DELETE')).status).toBe(404);
  expect(await ok(await f.call(stopped.path + '/' + stopId, 'DELETE'))).toMatchObject({ blockers: [{ id: null }] });
  await removed.dependency('DELETE');
  await removed.dependency('POST');
  const previous = await f.data(f.cookie, resolved.blockerPath);
  const complete = f.publicTeam.statuses.find(status => status.category === 'completed')!;
  const finished = await ok<{ version: number }>(await f.call(resolved.blockerPath, 'PATCH', {
    expectedVersion: previous.version, statusId: complete.id,
  }));
  await ok(await f.call(resolved.blockerPath, 'PATCH', {
    expectedVersion: finished.version, statusId: previous.status.id,
  }));

  expect((await stopped.promise(stopId, date)).status).toBe(404);
  expect((await removed.promise(removeId, date)).status).toBe(404);
  expect((await resolved.promise(resolveId, date)).status).toBe(404);
  const due = date + 'T12:00:00.000Z';
  await Promise.all([tick(due), tick(due)]);
  expect((await f.notices()).filter(item => item.blockerEta || item.eventId.startsWith('blocker-eta-reminder:'))).toHaveLength(0);
});

contractWith(it, 'PUSH-006', 'a read-only assignee keeps Inbox history without an actionable ETA or a new reminder', async () => {
  const f = await fixture();
  const pair = await f.pair('Review the release');
  const date = promisedDate();
  const id = (await pair.ask()).blockers[0].id!;
  await ok(await pair.promise(id, date));
  await ok(await f.call('/settings/operators/' + f.bobId + '/role', 'PATCH', { role: 'viewer', teamIds: [] }));

  const request = (await f.notices()).find(item => item.id === id);
  expect(request?.identifier).toBe(pair.blocker.identifier);
  expect(request?.blockerEta).toBeUndefined();
  expect((await pair.promise(id, date)).status).toBe(403);
  await tick(date + 'T12:00:00.000Z');
  expect(await f.notices()).toHaveLength(1);
  await ok(await f.call(pair.path + '/' + id, 'DELETE'));
  expect(await ok(await f.call(pair.path))).toEqual({ blockers: [] });
  expect((await f.call(pair.path, 'POST', { blocker: pair.blocker.identifier })).status).toBe(409);
});
