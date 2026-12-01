import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { collaborationFixture } from './collaboration-fixture';
import { testCookie } from './native-fixture';

async function json(response: Response, status = 200) {
  expect(response.status, await response.clone().text()).toBe(status);
  return response.json() as Promise<any>;
}

it('[ISSUE-020] native issue recovery respects authorship, sessions, versions and retention policy', async () => {
  const f = await collaborationFixture();
  const created = await json(await f.any(f.bobCookie, '/issues', 'POST', {
    teamId: f.initial.teams[0].id, title: 'Member can recover this report',
  }), 201);
  const issue = created.issue ?? created;
  const path = '/issues/' + issue.identifier;
  const read = () => f.data(f.bobCookie, path);
  const trash = (expectedVersion: number, cookie = f.bobCookie) =>
    f.any(cookie, path + '/trash', 'POST', { expectedVersion, confirmed: true });
  const undo = (actionId: string, cookie = f.bobCookie) =>
    f.any(cookie, '/issues/undo', 'POST', { actionId });

  const original = await read();
  await json(await trash(original.version, f.caraCookie), 403);
  await json(await trash(original.version + 1), 409);
  const deleted = await trash(original.version);
  const receipt = JSON.parse(deleted.headers.get('x-vector-undo')!);
  const trashBody = await json(deleted);
  expect(Date.parse(trashBody.purgeAt) - receipt.expiresAt + 10_000).toBe(30 * 86_400_000);
  expect(await json(await f.any(f.bobCookie, path), 410)).toMatchObject({ error: 'issue_deleted', canRestore: 1 });
  await json(await f.any(f.caraCookie, path + '/restore', 'POST'), 403);
  await json(await undo(receipt.actionId, await testCookie(env.DB, f.bob)), 409);
  expect((await json(await undo(receipt.actionId))).issues).toEqual([{ identifier: issue.identifier, version: original.version + 2 }]);
  await json(await undo(receipt.actionId), 409);
  expect(await read()).toMatchObject({ id: original.id, identifier: original.identifier, title: original.title });

  const deletedAgain = await trash((await read()).version);
  await json(deletedAgain);
  const nextReceipt = JSON.parse(deletedAgain.headers.get('x-vector-undo')!);
  await env.DB.prepare("UPDATE issue_activity SET next_value_json=json_set(next_value_json,'$.undo.expiresAt','2000-01-01T00:00:00.000Z') WHERE id=?")
    .bind(nextReceipt.actionId).run();
  await json(await undo(nextReceipt.actionId), 410);
  const list = '/settings/recently-deleted';
  expect((await f.data(f.bobCookie, list)).issues).toMatchObject([{ identifier: issue.identifier, deletedBy: expect.any(String) }]);
  expect((await f.data(f.caraCookie, list)).issues).toEqual([]);
  await json(await f.any(f.bobCookie, path + '/restore', 'POST'));
  expect((await read()).activity.filter((row: { kind: string }) => row.kind === 'issue.restored')).toHaveLength(2);

  await json(await f.any(f.bobCookie, list + '/retention', 'PATCH', { value: 7 }), 403);
  await json(await f.call(list + '/retention', 'PATCH', { value: 6 }), 400);
  await json(await f.call(list + '/retention', 'PATCH', { value: 7 }));
  await json(await f.call(list + '/member-deletion', 'PATCH', { value: true }));
  const optIn = await trash((await read()).version, f.caraCookie);
  const optInBody = await json(optIn);
  expect(Date.parse(optInBody.purgeAt) - JSON.parse(optIn.headers.get('x-vector-undo')!).expiresAt + 10_000).toBe(7 * 86_400_000);
  await json(await f.any(f.bobCookie, path + '/restore', 'POST'), 403);
  await json(await f.call(path + '/restore', 'POST'));
});
