import { env } from 'cloudflare:workers';
import { afterEach, expect, it } from 'vitest';
import { collaborationFixture } from './collaboration-fixture';
import { testCookie } from './native-fixture';
import { setupIntegrations } from './integration-fixture';
import { bindings } from './base-auth-fixture';
import { resetLimits } from './role-fixture';
import { scheduled } from '../../src/core/app/scheduled';

afterEach(resetLimits);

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
  await json(await f.any(f.bobCookie, path + '/sla'), 404);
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

it('[ISSUE-010 ISSUE-020] a Member cannot permanently erase a recoverable issue', async () => {
  const f = await collaborationFixture();
  const issue = await json(await f.any(f.bobCookie, '/issues', 'POST', {
    teamId: f.initial.teams[0].id, title: 'Member starts erasure with recovery',
  }), 201);
  const trash = '/issues/' + issue.identifier + '/trash';
  const deleted = await json(await f.any(f.bobCookie, trash, 'POST', { expectedVersion: issue.version, confirmed: true }));
  const permanent = { expectedVersion: deleted.version, confirmed: true };
  await json(await f.any(f.bobCookie, trash, 'DELETE', permanent), 403);
  await json(await f.any(f.bobCookie, '/issues/' + issue.identifier), 410);
  const receipt = await json(await f.call(trash, 'DELETE', permanent));
  expect(receipt).toMatchObject({ identifier: issue.identifier, cleanup: 'complete' });
  await json(await f.any(f.bobCookie, '/issues/' + issue.identifier), 404);
});

it('[ISSUE-010 ISSUE-020] erasing a parent records its removal even while the child is in Recently deleted', async () => {
  const f = await collaborationFixture();
  const create = (title: string) => f.any(f.bobCookie, '/issues', 'POST', {
    teamId: f.initial.teams[0].id, title,
  }).then(response => json(response, 201));
  const parent = await create('Parent to erase');
  const child = await create('Child to restore');
  const path = '/issues/' + child.identifier;
  await json(await f.any(f.bobCookie, path + '/parent', 'PATCH', {
    expectedVersion: child.version, parentIdentifier: parent.identifier,
  }));
  const deleted = await f.any(f.bobCookie, path + '/trash', 'POST', {
    expectedVersion: (await f.data(f.bobCookie, path)).version, confirmed: true,
  });
  const { version } = await json(deleted);
  const { actionId } = JSON.parse(deleted.headers.get('x-vector-undo')!);
  const parentPath = '/issues/' + parent.identifier;
  await json(await f.call(parentPath, 'DELETE', {
    expectedVersion: (await f.data(f.cookie, parentPath)).version, confirmed: true,
  }));
  await json(await f.any(f.bobCookie, '/issues/undo', 'POST', { actionId }), 409);
  await json(await f.any(f.bobCookie, path + '/restore', 'POST'));
  const restored = await f.data(f.bobCookie, path);
  expect(restored).toMatchObject({ id: child.id, version: version + 2, parent: null });
  expect(restored.activity).toContainEqual(expect.objectContaining({
    kind: 'issue.parent_changed', previousValue: { parentIdentifier: parent.identifier },
    nextValue: { parentIdentifier: null },
  }));
});

it('[ISSUE-020] a due personal reminder stays pending in Recently deleted and delivers once after restore', async () => {
  const f = await collaborationFixture();
  const issue = await json(await f.any(f.bobCookie, '/issues', 'POST', {
    teamId: f.initial.teams[0].id, title: 'Recoverable personal reminder',
  }), 201);
  const path = '/issues/' + issue.identifier;
  const remindAt = new Date(Date.now() + 7_200_000).toISOString();
  const reminder = await json(await f.any(f.bobCookie, path + '/reminders', 'POST', { remindAt }));
  const id = reminder.reminders[0].id;
  await json(await f.any(f.bobCookie, path + '/trash', 'POST', {
    expectedVersion: (await f.data(f.bobCookie, path)).version, confirmed: true,
  }));
  const tick = () => scheduled({ scheduledTime: Date.parse(remindAt) }, bindings);
  await tick();
  const delivered = () => env.DB.prepare('SELECT delivered_at,delivery_id FROM issue_reminders WHERE id=?').bind(id).first();
  expect(await delivered()).toEqual({ delivered_at: null, delivery_id: null });
  await json(await f.any(f.bobCookie, path + '/restore', 'POST'));
  await tick();
  const receipt = await delivered();
  expect(receipt).toEqual({ delivered_at: remindAt, delivery_id: expect.any(String) });
  await tick();
  expect(await delivered()).toEqual(receipt);
  expect(await env.DB.prepare('SELECT count(*) AS n FROM notifications WHERE event_id=?')
    .bind(receipt!.delivery_id).first('n')).toBe(1);
});

it('[ISSUE-020] deleted issue metadata stays behind current team and workspace visibility', async () => {
  const f = await collaborationFixture();
  const setup = await json(await f.call('/settings/teams', 'POST', { name: 'Private recovery', identifierPrefix: 'HIDE', isPrivate: true }));
  const team = setup.teams.find((item: { identifierPrefix: string }) => item.identifierPrefix === 'HIDE');
  await json(await f.call('/settings/teams/' + team.id + '/members/' + f.bob, 'PUT', { role: 'member' }));
  const issue = await json(await f.any(f.bobCookie, '/issues', 'POST', { teamId: team.id, title: 'Private recovery subject' }), 201);
  const path = '/issues/' + issue.identifier;
  const { workspace_id: workspace } = (await env.DB.prepare('SELECT workspace_id FROM teams WHERE id=?').bind(team.id).first())!;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO issue_alias_prefixes(workspace_id,prefix,active) VALUES(?,'OLD',1)").bind(workspace),
    env.DB.prepare("INSERT INTO issue_aliases(workspace_id,source,source_key,prefix,issue_id) VALUES(?,'linear','OLD-17','OLD',?)").bind(workspace, issue.id),
  ]);
  const alias = '/issues/OLD-17';
  expect(await f.data(f.bobCookie, alias)).toMatchObject({ id: issue.id });
  const response = await f.any(f.bobCookie, path + '/trash', 'POST', { expectedVersion: issue.version, confirmed: true });
  await json(response);
  const { actionId } = JSON.parse(response.headers.get('x-vector-undo')!);
  const list = '/settings/recently-deleted?team=' + team.id;
  expect((await f.data(f.bobCookie, list)).issues).toMatchObject([{ identifier: issue.identifier }]);
  expect((await f.data(f.caraCookie, list)).issues).toEqual([]);
  await json(await f.any(f.caraCookie, path), 404);
  await json(await f.any(f.bobCookie, alias), 410);
  await json(await f.any(f.caraCookie, alias), 404);
  await json(await f.any(f.caraCookie, path + '/restore', 'POST'), 404);
  const foreign = '01J00000000000000000000773';
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES(?,'Other','UTC','now','now')").bind(foreign),
    env.DB.prepare('UPDATE operators SET workspace_id=? WHERE id=?').bind(foreign, f.cara),
  ]);
  expect((await f.data(f.caraCookie, '/settings/recently-deleted')).issues).toEqual([]);
  await json(await f.any(f.caraCookie, path), 404);
  await json(await f.any(f.caraCookie, path + '/restore', 'POST'), 404);
  await json(await f.call('/settings/teams/' + team.id + '/members/' + f.bob, 'DELETE'));
  await json(await f.any(f.bobCookie, '/issues/undo', 'POST', { actionId }), 404);
  await json(await f.any(f.bobCookie, path + '/restore', 'POST'), 404);
  await json(await f.call(path + '/restore', 'POST'));
});

it('[ISSUE-020] recovery publishes one event per change and fences signed source replay through purge', async () => {
  const f = await setupIntegrations();
  const source = await f.source('recovery-monitor');
  const destination = await json(await f.call('/settings/integrations/destinations', 'POST', {
    name: 'Recovery receiver', url: 'https://receiver.example.com/events',
  }), 201);
  await json(await f.call('/settings/integrations/destinations/' + destination.id + '/subscriptions', 'PUT', {
    events: ['issue.deleted', 'issue.restored'], teamIds: [],
  }));
  const input = {
    title: 'Failed job output',
    teamId: f.initial.teams[0].id,
    sourceRecordId: 'job-output',
    sourceRevisionId: 'revision-1',
    observedAt: new Date().toISOString(),
  };
  const original = await json(await f.signed(source, input));
  const path = '/issues/' + original.identifier;
  const trash = async () => json(await f.call(path + '/trash', 'POST', {
    expectedVersion: (await json(await f.call(path))).version, confirmed: true,
  }));
  await trash();
  expect((await f.signed(source, input)).status).toBe(410);
  expect((await f.signed(source, { ...input, sourceRevisionId: 'revision-2' })).status).toBe(410);
  await json(await f.call(path + '/restore', 'POST'));
  expect(await json(await f.signed(source, input))).toEqual({ ...original, reused: true });
  const events = await env.DB.prepare(`SELECT event FROM vector_webhook_events
    WHERE destination_id=? AND json_extract(body,'$.identifier')=? ORDER BY rowid`)
    .bind(destination.id, original.identifier).all();
  expect(events.results).toEqual([{ event: 'issue.deleted' }, { event: 'issue.restored' }]);

  const { purgeAt } = await trash();
  const run = (scheduledTime: number) => scheduled({ scheduledTime }, bindings);
  await run(Date.parse(purgeAt) - 1);
  await json(await f.call(path), 410);
  await run(Date.parse(purgeAt));
  await run(Date.parse(purgeAt) + 1);
  await json(await f.call(path), 404);
  expect((await f.signed(source, input)).status).toBe(410);
  const count = await env.DB.prepare("SELECT count(*) n FROM audit_records WHERE subject_identifier=? AND action='issue.purged'")
    .bind(original.identifier).first('n');
  expect(count).toBe(1);
});
