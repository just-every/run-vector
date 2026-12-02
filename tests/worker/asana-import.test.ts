import { env } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import { expect, it } from 'vitest';
import resources from '../fixtures/import/asana/resources.jsonl?raw';
import projects from '../fixtures/import/asana/projects.json?raw';
import memberships from '../fixtures/import/asana/memberships.json?raw';
import { setupImport } from './data-import-fixture';
import { bindings, request, signIn } from './base-auth-fixture';
import type { Receipt } from '../../src/core/features/data/import/asana/receipt';

const taskGid = '1209500000000001';
type Review = { result: Receipt & { id: string }; fingerprint: string; effectiveAt: string; replayed: boolean };
const b64 = (raw: string | Uint8Array) => Buffer.from(raw).toString('base64');
async function gzip(text: string) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
async function count(sql: string) {
  return await env.DB.prepare(sql).first<number>('n');
}
const read = async <T>(response: Response): Promise<T> => {
  expect(response.status, response.ok ? undefined : await response.clone().text()).toBe(200);
  return response.json() as Promise<T>;
};

it('[DATA-019] reviews and atomically moves Asana resource JSONL and API files, reconciling people, work and every loss', async () => {
  const f = await setupImport();
  await env.DB.prepare('UPDATE operators SET name=? WHERE id=?').bind('Nora Kestrel', f.owner).run();
  const people = memberships.replace('nora.kestrel@example.com', bindings.FIRST_OWNER_EMAIL!);
  const files = { resources: b64(await gzip(resources)), projects: b64(projects), memberships: b64(people) };
  const endpoints = { preview: '/data/import/asana/preview', apply: '/data/import/asana/apply' };
  const before = await f.effects();
  const outbox = await count('SELECT count(*) AS n FROM rer_mail_development_outbox');
  expect((await f.call(endpoints.preview, 'POST', { ...files, resources: b64('{"data":[]}') })).status).toBe(400);
  expect((await f.call(endpoints.preview, 'POST', { ...files, projects: b64(projects.replace('"next_page": null', '"next_page": {"offset":"more"}')) })).status).toBe(400);
  const changedDuplicate = JSON.parse(resources.trim().split('\n').at(-1)!);
  changedDuplicate.name = 'Changed duplicate';
  expect((await f.call(endpoints.preview, 'POST', { ...files, resources: b64(resources + JSON.stringify(changedDuplicate) + '\n') })).status).toBe(400);
  const preview = await read<Review>(await f.call(endpoints.preview, 'POST', files));
  const receipt = preview.result;
  expect(preview.replayed).toBe(false);
  expect(receipt.counts.tasks).toEqual({ in: 362, carried: 360, notCarried: 2, reused: 0 });
  expect(receipt.counts.people).toEqual({ in: 62, carried: 60, notCarried: 2, reused: 1 });
  expect(receipt.counts.attachments).toEqual({ in: 1, carried: 0, notCarried: 1, reused: 0 });
  expect(receipt.omitted).toEqual(expect.arrayContaining([
    { entity: 'tasks', id: '1209500000000005', reason: 'duplicate_resource' },
    { entity: 'tasks', id: '1209500000000361', reason: 'task_has_unverified_project_visibility' },
    { entity: 'dependencies', id: '1209500000000005:1209500000001000', reason: 'related_task_not_carried' },
  ]));
  for (const [kind, totals] of Object.entries(receipt.counts)) {
    expect(totals.in).toBe(totals.carried + totals.notCarried);
    expect(receipt.omitted.filter(item => item.entity === kind)).toHaveLength(totals.notCarried);
  }
  const body = { ...files, effectiveAt: preview.effectiveAt, fingerprint: preview.fingerprint, acknowledgeOmissions: false };
  expect(await count('SELECT count(*) AS n FROM issues')).toBe(0);
  expect((await f.call(endpoints.apply, 'POST', body)).status).toBe(400);
  expect((await f.call(endpoints.apply, 'POST', { ...body, acknowledgeOmissions: true, fingerprint: 'f'.repeat(64) })).status).toBe(409);
  expect(await count('SELECT count(*) AS n FROM vector_asana_imports')).toBe(0);
  const approved = { ...body, acknowledgeOmissions: true };
  const applied = await read<Review>(await f.call(endpoints.apply, 'POST', approved));
  expect(applied.result).toEqual(receipt);
  expect(applied.replayed).toBe(false);

  const nativeCounts = {
    tasks: 'SELECT count(*) AS n FROM issues',
    people: "SELECT count(*) AS n FROM operators o JOIN vector_auth_operators m ON m.operator_id=o.id JOIN oa_operators a ON a.id=m.auth_id WHERE a.status='active' AND o.removed_at IS NULL",
    comments: 'SELECT count(*) AS n FROM issue_comments',
    followers: 'SELECT count(*) AS n FROM issue_followers',
    projects: 'SELECT count(*) AS n FROM projects',
    teams: 'SELECT count(*)-1 AS n FROM teams',
    teamMemberships: 'SELECT count(*)-1 AS n FROM team_members',
    taskProjects: 'SELECT count(*) AS n FROM issues WHERE project_id IS NOT NULL',
    parents: 'SELECT count(*) AS n FROM issue_parents',
    dependencies: 'SELECT count(*) AS n FROM issue_dependencies',
    attachments: 'SELECT count(*) AS n FROM issue_files',
  };
  for (const [kind, query] of Object.entries(nativeCounts)) expect(await count(query), kind).toBe(receipt.counts[kind].carried);
  expect(await f.effects()).toEqual(before);
  expect(await count('SELECT count(*) AS n FROM rer_mail_development_outbox')).toBe(outbox);
  expect(await count("SELECT count(*) AS n FROM oa_tokens WHERE kind='invite'")).toBe(0);

  const original = JSON.parse(resources.split('\n')[0]);
  const ownerView = await read<{ id: string; title: string; description: string; identifier: string; importedFrom: { sourceId: string }; assignee: { name: string } }>(
    await f.call('/issues/ASANA-' + taskGid));
  expect(ownerView).toMatchObject({ title: original.name, description: original.notes, importedFrom: { sourceId: taskGid } });
  const saved = await env.DB.prepare('SELECT title,description,due_date,start_date,created_at,updated_at FROM issues WHERE id=?').bind(ownerView.id).first();
  expect(saved).toEqual({ title: original.name, description: original.notes, due_date: '2026-05-21', start_date: '2026-05-12',
    created_at: '2026-05-11T18:10:00.000Z', updated_at: original.modified_at });
  const archived = await env.DB.prepare("SELECT archived_at,lifecycle,description FROM projects WHERE name='API cleanup 2025'").first();
  expect(archived).toEqual({ archived_at: '2026-10-15T12:00:00.000Z', lifecycle: 'completed',
    description: 'Archived after the API clients migrated.\nHistorical work stays linked.' });
  expect(await env.DB.prepare('SELECT imported_author_name,body,created_at FROM issue_comments WHERE issue_id=?').bind(ownerView.id).first())
    .toEqual({ imported_author_name: original.stories[0].created_by.name, body: original.stories[0].text, created_at: original.stories[0].created_at });

  const again = await read<Review>(await f.call(endpoints.apply, 'POST', approved));
  expect(again).toEqual({ result: applied.result, replayed: true });
  expect(await count('SELECT count(*) AS n FROM vector_asana_imports')).toBe(1);
  expect(await count("SELECT count(*) AS n FROM audit_records WHERE action='asana.imported'")).toBe(1);
  expect(await f.effects()).toEqual(before);
  expect((await f.call(endpoints.preview, 'POST', { ...files, resources: b64(resources.replace('stale routing keys', 'revised routing keys')) })).status).toBe(409);

  // Standard sign-in exercises imported admission after checking that import sent nothing.
  const customer = await signIn('ren.kestrel@example.com');
  const customerIssue = await read<{ id: string; title: string; description: string }>(await request('/api/issues/' + ownerView.identifier, 'GET', undefined, customer));
  const subscription = await read<{ following: boolean }>(await request('/api/issues/' + ownerView.identifier + '/subscription', 'GET', undefined, customer));
  expect(subscription.following).toBe(true);
  expect(customerIssue).toMatchObject({ id: ownerView.id, title: original.name, description: original.notes });
  expect((await request('/api' + endpoints.preview, 'POST', files, customer)).status).toBe(403);
  const importedAdmin = await signIn('sofia.kestrel@example.com');
  expect((await request('/api' + endpoints.apply, 'POST', approved, importedAdmin)).status).toBe(403);
  expect((await request('/api/issues/' + ownerView.identifier)).status).toBe(401);
});
