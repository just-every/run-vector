import { env } from 'cloudflare:workers';
import { beforeAll, expect, it } from 'vitest';
import { Buffer } from 'node:buffer';
import { harborlight } from '../fixtures/import/linear/harborlight.mjs';
import { linearColumns } from '../fixtures/import/linear/generate.mjs';
import { setupImport } from './data-import-fixture';
import type { ImportInput } from '../../src/core/features/data/import/types';
import type { ImportJob } from '../../vendor/base/import-kit/src/d1/index';
import { invite, request } from './base-auth-fixture';

let f: Fixture;
beforeAll(async () => { f = await setupImport(); });

const encoded = (value: string) => Buffer.from(value).toString('base64');
type Fixture = Awaited<ReturnType<typeof setupImport>>;
function issueFile(f: Fixture, nodes: object[], teams = [f.team], duplicate = false): ImportInput {
  const rows = teams.map((team, i) => {
    const cells: Record<string, string> = { ID: 'SRC-' + (i + 1), Team: team.name, Title: 'Moved issue ' + i,
      Status: team.statuses.find(s => s.category === 'unstarted')!.name, Priority: 'Low' };
    return linearColumns.map((field: string) => cells[field] ?? '').join(',');
  });
  if (duplicate) rows.push(rows[0]);
  return { format: 'linear-api-json', source: 'review-' + crypto.randomUUID(), name: 'issues.csv', mapping: {},
    base64: encoded([linearColumns.join(','), ...rows].join('\n')), api: { name: 'issues.json', base64: encoded(JSON.stringify({ issues: nodes })) } };
}
const roster = (people: typeof harborlight.people) => ({ data: { users: { nodes: people, pageInfo: { hasNextPage: false } } } });

it('requires separate destination teams for explicit and implicit source team mappings across the roster', async () => {
  const people = structuredClone(harborlight.people.slice(2, 4));
  people[0].teamMemberships.nodes[0].team.key = f.team.identifierPrefix;
  const res = await f.call('/data/import/linear-roster', 'POST', { export: roster(people), teamPrefixes: { ENG: f.team.identifierPrefix } });
  expect(res.status).toBe(400);
  expect(await env.DB.prepare('SELECT count(*) FROM operators').first('count(*)')).toBe(1);
});

it('keeps a guest out of a public destination for a Linear restricted team', async () => {
  const person = structuredClone(harborlight.people[3]);
  Object.assign(person.teamMemberships.nodes[0].team, { key: f.team.identifierPrefix, private: false, visibility: 'restricted' });
  const body = { export: roster([person]) };
  const preview = await (await f.call('/data/import/linear-roster', 'POST', body)).json() as { fingerprint: string };
  const applied = await f.call('/data/import/linear-roster', 'POST', { ...body, fingerprint: preview.fingerprint });
  expect(await applied.json()).toMatchObject({ created: 0, people: { reportedNotCarried: 1 }, memberships: [{ sourceId: person.teamMemberships.nodes[0].id, carried: false }] });
  expect(await env.DB.prepare('SELECT id FROM operators WHERE email=?').bind(person.email).first()).toBeNull();
});

it('reports a source owner whose Vector role would grant extra private teams', async () => {
  await f.mutate('/settings/teams', 'POST', { name: 'Finance', identifierPrefix: 'FIN', isPrivate: true });
  const person = structuredClone(harborlight.people[2]);
  person.owner = true;
  Object.assign(person.teamMemberships.nodes[0].team, { key: f.team.identifierPrefix, visibility: 'public' });
  const body = { export: roster([person]) };
  const review = await (await f.call('/data/import/linear-roster', 'POST', body)).json() as { fingerprint: string };
  const applied = await f.call('/data/import/linear-roster', 'POST', { ...body, fingerprint: review.fingerprint });
  expect(await applied.json()).toMatchObject({ created: 0, rows: [{ sourceId: person.id, carried: false }] });
});

it('keeps private issues unpublished if team visibility changes before a staged batch', async () => {
  const privacy = '/settings/teams/' + f.team.id + '/privacy';
  await f.mutate(privacy, 'PUT', { isPrivate: true });
  const input = issueFile(f, [{ identifier: 'SRC-1', team: { visibility: 'private' } }]);
  const review = await f.preview(input);
  expect(review.ready).toBe(true);
  const run = await (await f.apply(input, review)).json() as ImportJob;
  await f.mutate(privacy, 'PUT', { isPrivate: false });
  expect((await f.call('/data/import/runs/' + run.id + '/resume', 'POST', {})).status).toBe(409);
  expect(await env.DB.prepare('SELECT id FROM issues').first()).toBeNull();
});

it('shows imported duplicate links only while a reader has access to both issues', async () => {
  await f.mutate('/settings/teams', 'POST', { name: 'Second team', identifierPrefix: 'SECOND' });
  const second = (await f.state()).teams.find(t => t.identifierPrefix === 'SECOND')!;
  const member = await invite('reader@example.test', f.cookie);
  const run = await f.publish(issueFile(f, [{ identifier: 'SRC-1', relations: { nodes: [{ type: 'duplicate', relatedIssue: { identifier: 'SRC-2' } }] } },
    { identifier: 'SRC-2' }], [f.team, second]));
  const { mapping } = await (await f.call('/data/import/runs/' + run.id + '/report')).json() as {mapping: {identifier: string}[]};
  const path = '/api/issues/' + mapping[0].identifier + '/discussion';
  const links = async () => (await (await request(path, 'GET', undefined, member)).json() as {links: {name: string}[]}).links;
  expect(await links()).toEqual([expect.objectContaining({ url: '/app/issues/' + mapping[1].identifier })]);
  const nativeUrl = 'https://other.example.test/app/issues/' + mapping[1].identifier;
  expect((await f.call('/issues/' + mapping[0].identifier + '/links', 'POST', {
    name: 'Duplicate of ' + mapping[1].identifier, url: nativeUrl,
  })).status).toBe(201);
  await f.mutate('/settings/teams/' + second.id + '/privacy', 'PUT', { isPrivate: true });
  expect((await request('/api/issues/' + mapping[1].identifier, 'GET', undefined, member)).status).toBe(404);
  expect(await links()).toEqual([expect.objectContaining({ url: nativeUrl })]);
});

it('checks each file in its reviewed position on replay', async () => {
  const input = issueFile(f, [{ identifier: 'SRC-1', subscribers: { nodes: [] } }]);
  const review = await f.preview(input);
  const job = await f.finish(await (await f.apply(input, review)).json() as ImportJob);
  expect((await f.apply(input, review)).status).toBe(200);
  const changed = [{ ...input, api: undefined }, { ...input, api: { ...input.api!, base64: input.base64 } }];
  for (const value of changed) expect((await f.apply(value, review)).ok).toBe(false);
  expect((await f.call('/data/import/runs/' + job.id)).status).toBe(200);
});

it('reports absent subscriber data for each unenriched issue', async () => {
  const input = issueFile(f, [{ identifier: 'SRC-1', subscribers: { nodes: [{ id: 'former', email: 'former@example.test' }] } },
    { identifier: 'SRC-2' }], [f.team, f.team], true);
  const preview = await f.preview(input);
  expect(preview.ready).toBe(true);
  expect(preview.omissions.filter(o => o.field === 'api subscribers').map(o => o.row).sort()).toEqual([2, 3]);
});

it('retains the original subscription omission when a duplicate source is reviewed again', async () => {
  const input = issueFile(f, [{ identifier: 'SRC-1', subscribers: { nodes: [{ id: 'former', email: 'former@example.test' }] } }], [f.team], true);
  const preview = await f.preview(input);
  expect(preview.omissions).toEqual(expect.arrayContaining([expect.objectContaining({code: 'unresolved_subscriber'})]));
  await f.finish(await (await f.apply(input, preview)).json() as ImportJob);
  const again = await f.preview(input);
  expect(again.ready).toBe(true);
  expect(again.omissions).toEqual(expect.arrayContaining(preview.omissions));
});

it('counts one new identity and one audit entry for concurrent applications of the same roster', async () => {
  const person = structuredClone(harborlight.people[8]);
  person.teamMemberships.nodes = [];
  const body = { export: roster([person]) };
  const path = '/data/import/linear-roster';
  const preview = await (await f.call(path, 'POST', body)).json() as { fingerprint: string };
  const auditCount = () => env.DB.prepare("SELECT count(*) n FROM audit_records WHERE action='operator.linear_roster_imported'").first<number>('n');
  const before = await auditCount();
  const results = await Promise.all([1, 2].map(async () => {
    const response = await f.call(path, 'POST', { ...body, fingerprint: preview.fingerprint });
    expect(response.status).toBe(200);
    return (await response.json() as { created: number }).created;
  }));
  expect(results.sort()).toEqual([0, 1]);
  expect(await auditCount()).toBe(before! + 1);
});

it('reports a matched guest whose existing grants exceed the new source roster', async () => {
  const person = structuredClone(harborlight.people[3]);
  person.id = crypto.randomUUID();
  person.email = 'guest-review@example.test';
  await f.mutate('/settings/teams', 'POST', { name: 'Guest private team', identifierPrefix: 'GUEST', isPrivate: true });
  const finance = (await f.state()).teams.find(t => t.identifierPrefix === 'GUEST')!;
  const membership = person.teamMemberships.nodes[0];
  membership.team = { key: f.team.identifierPrefix, private: false, visibility: 'public' };
  person.teamMemberships.nodes.push({ ...membership, id: crypto.randomUUID(),
    team: { key: finance.identifierPrefix, private: true, visibility: 'private' } });
  const path = '/data/import/linear-roster';
  const body = { export: roster([person]) };
  const review = await (await f.call(path, 'POST', body)).json() as { fingerprint: string };
  expect(await (await f.call(path, 'POST', { ...body, fingerprint: review.fingerprint })).json()).toMatchObject({ created: 1 });
  person.teamMemberships.nodes.pop();
  const next = await (await f.call(path, 'POST', body)).json();
  expect(next).toMatchObject({ people: { reportedNotCarried: 1 }, rows: [{ sourceId: person.id, carried: false }] });
});

it('requires the final GraphQL page before accepting an enrichment connection', async () => {
  for (const field of ['comments', 'attachments', 'relations', 'subscribers']) {
    const input = issueFile(f, [{ identifier: 'SRC-1', [field]: { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'next' } } }]);
    const review = await f.preview(input);
    expect(review.ready, field).toBe(false);
    expect(review.errors).toContainEqual(expect.objectContaining({ row: 1, field: 'api ' + field }));
  }
});

it('reconciles repeated Linear relations and a new blocker of an already imported issue', async () => {
  const blocks = { type: 'blocks', relatedIssue: { identifier: 'SRC-2' } };
  const related = (identifier: string) => ({ type: 'related', relatedIssue: { identifier } });
  const input = issueFile(f, [
    { identifier: 'SRC-1', relations: { nodes: [blocks, blocks, related('SRC-2')] } },
    { identifier: 'SRC-2', relations: { nodes: [related('SRC-1')] } },
  ], [f.team, f.team]);
  const review = await f.preview(input);
  expect(review.ready).toBe(true);
  expect.soft(review.omissions.filter(o => o.code === 'duplicate_linear_relation').map(o => o.row).sort()).toEqual([2, 3]);
  const committed = await f.finish(await (await f.apply(input, review)).json() as ImportJob);
  const report = await (await f.call('/data/import/runs/' + committed.id + '/report')).json();
  expect(report).toMatchObject({ effects: { counts: { related: { written: 1 }, dependencies: { written: 1 } } } });

  const extended = issueFile(f, [...JSON.parse(Buffer.from(input.api!.base64, 'base64').toString()).issues,
    { identifier: 'SRC-3', relations: { nodes: [blocks] } }], [f.team, f.team, f.team]);
  const next = await f.preview({ ...extended, source: input.source });
  expect(next.ready).toBe(true);
  expect(next.omissions).toContainEqual(expect.objectContaining({row: 4, code: 'retained_blocks_target'}));
});
