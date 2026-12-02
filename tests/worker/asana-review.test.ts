import { env } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import { reset } from 'cloudflare:test';
import { beforeEach, expect, it } from 'vitest';
import { MutationAccessError, mutationDatabase } from '../../src/core/features/auth/mutation-database';
import { previewAsana, applyAsana } from '../../src/core/features/data/import/asana/service';
import { importedFromStatement } from '../../src/core/features/data/import/issue-source';
import { readDestination } from '../../src/core/features/data/import/asana/catalogue';
import { setupImport } from './data-import-fixture';
import { asanaFiles } from './asana-fixture';
import { request, signIn } from './base-auth-fixture';
import type { Receipt } from '../../src/core/features/data/import/asana/receipt';

beforeEach(reset);

const unpack = (s: string) => JSON.parse(Buffer.from(s, 'base64').toString());
const pack = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64');
const team = unpack(asanaFiles.resources);
const initial = unpack(asanaFiles.memberships).data[0];
const membership = (i: number, extra = {}) => ({
  ...initial, gid: String(7200 + i), is_view_only: false,
  user: { ...initial.user, gid: String(7100 + i), email: 'person' + i + '@example.test' }, ...extra,
});
const confirmJoined = (m: ReturnType<typeof membership>) => ({
  membership_gid: m.gid, user_gid: m.user.gid, email: m.user.email,
});
type Review = { result: Receipt; fingerprint: string; effectiveAt: string };
async function publish(f: Awaited<ReturnType<typeof setupImport>>, files: typeof asanaFiles) {
  const preview = await f.call('/data/import/asana/preview', 'POST', files);
  expect(preview.status, await preview.clone().text()).toBe(200);
  const review = await preview.json() as Review;
  const applied = await f.call('/data/import/asana/apply', 'POST', {
    ...files, fingerprint: review.fingerprint, effectiveAt: review.effectiveAt, acknowledgeOmissions: true,
  });
  expect(applied.status, await applied.clone().text()).toBe(200);
  expect((await applied.json() as Review).result).toEqual(review.result);
  return review.result;
}

it('[DATA-019] activates only confirmed joined identities, retaining view-only access and restore admission', async () => {
  const f = await setupImport();
  await env.DB.prepare("INSERT INTO vector_restore_status(id,import_id,effects_held) VALUES(1,'fixture',0)").run();
  await env.DB.prepare("INSERT INTO vector_restore_operator_grants SELECT auth_id,'2026-01-01' FROM vector_auth_operators WHERE operator_id=?").bind(f.owner).run();
  const pending = membership(0), viewer = membership(1, { is_view_only: true }), unknown = membership(2);
  const compact = membership(3);
  const data = [pending, viewer, { ...unknown, is_view_only: null }, { ...compact, resource_type: undefined, user: { gid: compact.user.gid, name: 'Compact User' } }];
  const confirmations = [viewer, unknown, compact].map(confirmJoined);
  const files = { ...asanaFiles, memberships: pack({ data, vector_confirmed_joined: confirmations }) };
  const mismatch = { ...files, memberships: pack({ data, vector_confirmed_joined: [{ ...confirmations[0], user_gid: pending.user.gid }] }) };
  expect.soft((await f.call('/data/import/asana/preview', 'POST', mismatch)).status).toBe(400);
  const receipt = await publish(f, files);
  expect.soft(receipt.counts.people).toMatchObject({ in: 4, carried: 2, notCarried: 2 });
  expect.soft(receipt.omitted.map(row => row.id)).toEqual(expect.arrayContaining([pending.gid, unknown.gid]));
  const people = await env.DB.prepare('SELECT email,role FROM operators WHERE id<>? ORDER BY email').bind(f.owner).all();
  expect.soft(people.results).toEqual([{ email: viewer.user.email, role: 'viewer' }, { email: compact.user.email, role: 'member' }]);
  const login = await request('/auth/request', 'POST', { email: viewer.user.email });
  expect(login.status).toBe(202);
  const mail = await env.DB.prepare("SELECT count(*) n FROM rer_mail_development_outbox WHERE json_extract(message,'$.to[0]')=?").bind(viewer.user.email).first<number>('n');
  expect(mail).toBe(1);
  const viewerSession = await signIn(compact.user.email);
  expect((await request('/api/session', 'GET', undefined, viewerSession)).status).toBe(200);
});

it('[DATA-019] carries timed calendar dates and reconciles repeated placements and individual project followers', async () => {
  const f = await setupImport();
  await env.DB.prepare("UPDATE workspace_settings SET timezone='America/Los_Angeles'").run();
  const person = membership(0);
  const project = { gid: '7400', team, workspace: initial.workspace,
    name: 'Launch', archived: false, privacy_setting: 'public_to_workspace', default_access_level: 'editor',
    members: [], followers: [person.user, { gid: '7999' }], completed: true };
  const task = { gid: '7500', resource_type: 'task', workspace: initial.workspace, resource_subtype: 'default_task',
    name: 'Ship', projects: [project, project], memberships: [{ project }], completed: false, assignee: person.user,
    created_at: '2026-01-01T00:00:00Z', modified_at: '2026-01-01T00:00:00Z',
    likes: [{ gid: '7951' }], start_at: '2026-05-20T03:00:00Z', due_at: '2026-05-21T03:00:00Z' };
  const files = {
    resources: Buffer.from([team, task].map(x => JSON.stringify(x)).join('\n')).toString('base64'),
    projects: pack({ data: [project], vector_workspace_editable: [project.gid] }),
    memberships: pack({ data: [person], vector_confirmed_joined: [confirmJoined(person)] }),
  };
  const receipt = await publish(f, files);
  expect.soft(await env.DB.prepare('SELECT start_date,due_date FROM issues').first()).toEqual({ start_date: '2026-05-19', due_date: '2026-05-20' });
  expect.soft(await env.DB.prepare('SELECT count(*) n FROM due_reminder_suppressions').first('n')).toBe(2);
  expect.soft(await env.DB.prepare('SELECT lifecycle FROM projects').first('lifecycle')).toBe('completed');
  expect.soft(receipt.counts.taskProjects).toMatchObject({ in: 2, carried: 1, notCarried: 1 });
  expect.soft(receipt.omitted).toContainEqual(expect.objectContaining({ id: '7500:likes:7951' }));
  expect.soft(receipt.counts.projectFollowers).toMatchObject({ in: 2, carried: 0, notCarried: 2 });
  expect.soft(receipt.omitted.filter(r => r.entity === 'projectFollowers').map(r => r.id)).toEqual(['7400:7100', '7400:7999']);
  expect.soft(receipt.fieldDifferences).toEqual(expect.arrayContaining(['followers','stories','attachments'].map(field => expect.objectContaining({ id: task.gid, field }))));
});

it('[DATA-019] withholds public projects with restricted or unverified editing rights and their tasks', async () => {
  const f = await setupImport();
  const data = ['viewer','editor','commenter'].map((access, i) => ({ gid: String(8100+i), resource_type: 'project',
    workspace: initial.workspace, team, name: access, archived: false, privacy_setting: 'public_to_workspace', default_access_level: access, members: [] }));
  const tasks = data.map((project, i) => ({ gid: String(8300+i), resource_type: 'task', resource_subtype: 'default_task',
    workspace: initial.workspace, name: project.name, projects: [project], completed: false, likes: [{ gid: '7952' }],
    created_at: '2026-01-01T00:00:00Z', modified_at: '2026-01-01T00:00:00Z' }));
  const receipt = await publish(f, { ...asanaFiles, projects: pack({ data, vector_workspace_editable: [data[0].gid, data[2].gid] }),
    resources: Buffer.from([team, ...tasks].map(r => JSON.stringify(r)).join('\n')).toString('base64') });
  expect.soft(receipt.omitted).toContainEqual(expect.objectContaining({ id: '8300:likes:7952' }));
  expect.soft(receipt.counts.projects).toMatchObject({ in: 3, carried: 0, notCarried: 3 });
  expect.soft(receipt.counts.tasks).toMatchObject({ in: 3, carried: 0, notCarried: 3 });
  expect(await env.DB.prepare('SELECT count(*) n FROM issues').first('n')).toBe(0);
});

it('[DATA-019] reads only candidate email collisions without loading a foreign identity', async () => {
  const f = await setupImport();
  const workspace = (await env.DB.prepare('SELECT workspace_id FROM operators WHERE id=?').bind(f.owner).first<string>('workspace_id'))!;
  await env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES('other','Other','UTC','2026-01-01','2026-01-01')").run();
  await env.DB.prepare("INSERT INTO operators(id,workspace_id,name,email,role,created_at,updated_at) VALUES('foreign-user','other','Private Name','foreign@example.test','member','2026-01-01','2026-01-01')").run();
  const destination = await readDestination(env.DB, workspace, ['foreign@example.test'], initial.workspace.gid);
  expect([...destination.people.keys()]).toEqual(['foreign@example.test']);
  expect(destination.people.get('foreign@example.test')).toEqual({ email: 'foreign@example.test', id: null, name: null, status: null });
});

it('[DATA-019] refuses inconsistent source workspaces and keeps native issue provenance in its destination', async () => {
  const f = await setupImport();
  const mixed = [team, { gid: '9400', resource_type: 'message', workspace: { gid: '9900' } }];
  expect.soft((await f.call('/data/import/asana/preview', 'POST', { ...asanaFiles,
    resources: Buffer.from(mixed.map(row => JSON.stringify(row)).join('\n')).toString('base64') })).status).toBe(400);

  const issue = await f.create();
  await env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES('other','Other','UTC','2026-01-01','2026-01-01')").run();
  await env.DB.prepare("INSERT INTO vector_asana_imports VALUES('other','9900','other-run','digest','{}','2026-01-01')").run();
  await env.DB.prepare("INSERT INTO issue_activity(id,issue_id,kind,next_value_json,created_at,updated_at) VALUES('history',?,'issue.imported',?,'2026-01-01','2026-01-01')")
    .bind(issue.id, JSON.stringify({ sourceId: '9400', runId: 'other-run' })).run();
  expect(await importedFromStatement(env.DB, issue.id).first()).toBeNull();
});

it('[DATA-019] requires the admitted session to stay active when reading a stored receipt', async () => {
  const f = await setupImport();
  await publish(f, asanaFiles);
  const fence = await env.DB.prepare(`SELECT s.id AS sessionId,s.operator_version AS operatorVersion
    FROM oa_sessions s JOIN vector_auth_operators m ON m.auth_id=s.operator_id WHERE m.operator_id=?`)
    .bind(f.owner).first<{ sessionId: string; operatorVersion: number }>();
  const workspace = (await env.DB.prepare('SELECT workspace_id FROM operators WHERE id=?').bind(f.owner).first<string>('workspace_id'))!;
  const actor = { workspace, id: f.owner, fence: fence! };
  const admitted = mutationDatabase(env.DB, actor.id, actor.fence);
  await env.DB.prepare('UPDATE oa_sessions SET revoked_at=1 WHERE id=?').bind(actor.fence.sessionId).run();
  await expect.soft(previewAsana(admitted, actor, asanaFiles)).rejects.toBeInstanceOf(MutationAccessError);
  await expect(applyAsana(admitted, actor, asanaFiles, '0'.repeat(64), '2026-01-01T00:00:00Z', true)).rejects.toBeInstanceOf(MutationAccessError);
});

it('[DATA-019] rolls back a late write failure and returns the receipt when an identical retry overlaps publication', async () => {
  const f = await setupImport();
  const preview = await f.call('/data/import/asana/preview', 'POST', asanaFiles);
  const review = await preview.json() as Review;
  const approved = { ...asanaFiles, effectiveAt: review.effectiveAt, fingerprint: review.fingerprint, acknowledgeOmissions: true };
  const apply = () => f.call('/data/import/asana/apply', 'POST', approved);
  const initialTeams = await env.DB.prepare('SELECT count(*) n FROM teams').first('n');
  await env.DB.prepare("CREATE TRIGGER unavailable_audit BEFORE INSERT ON audit_records WHEN NEW.action='asana.imported' BEGIN SELECT RAISE(ABORT,'fixture audit unavailable'); END").run();
  expect((await apply()).status).toBe(503);
  expect(await env.DB.prepare('SELECT count(*) n FROM vector_asana_imports').first('n')).toBe(0);
  expect(await env.DB.prepare('SELECT count(*) n FROM teams').first('n')).toBe(initialTeams);
  await env.DB.prepare('DROP TRIGGER unavailable_audit').run();

  const fence = (await env.DB.prepare('SELECT id AS sessionId,operator_version AS operatorVersion FROM oa_sessions').first<{ sessionId: string; operatorVersion: number }>())!;
  const workspace = (await env.DB.prepare('SELECT workspace_id FROM operators WHERE id=?').bind(f.owner).first<string>('workspace_id'))!;
  let published = false;
  // Commit the first request after the retry's first database snapshot.
  const overlapping = new Proxy(env.DB, { get(db, key) {
    if (key === 'batch') return async (statements: D1PreparedStatement[]) => {
      const results = await db.batch(statements);
      if (!published) {
        published = true;
        expect((await apply()).status).toBe(200);
      }
      return results;
    };
    const value = Reflect.get(db, key, db);
    return typeof value === 'function' ? value.bind(db) : value;
  } });
  const retry = await applyAsana(overlapping, { id: f.owner, workspace, fence }, asanaFiles, review.fingerprint, review.effectiveAt, true);
  expect(retry).toEqual({ replayed: true, result: review.result });
  expect(await env.DB.prepare("SELECT count(*) n FROM audit_records WHERE action='asana.imported'").first('n')).toBe(1);
});
