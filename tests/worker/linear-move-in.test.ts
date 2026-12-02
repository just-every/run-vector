import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { Buffer } from 'node:buffer';
import { harborlight } from '../fixtures/import/linear/harborlight.mjs';
import { setupImport } from './data-import-fixture';
import { request, signIn } from './base-auth-fixture';
import { discussionSchema } from '../../src/core/features/discussion/schema';
import type { ImportInput } from '../../src/core/features/data/import/types';
import type { ImportReport } from '../../src/core/features/data/import/report';
import type { ImportJob } from '../../vendor/base/import-kit/src/d1/index';

const count = (table: string) => env.DB.prepare('SELECT count(*) AS n FROM ' + table).first<number>('n');
const b64 = (text: string) => Buffer.from(text).toString('base64');

it('[DATA-008] moves a documented Linear issue export, GraphQL roster and subscribers through reviewed file doors', async () => {
  const f = await setupImport();
  await f.mutate('/settings/teams/' + f.team.id, 'PATCH', { name: 'Engineering', identifierPrefix: 'VENG' });
  for (const team of harborlight.teams.slice(1)) await f.mutate('/settings/teams', 'POST', { name: team.name, identifierPrefix: 'V' + team.key });
  const ops = (await f.state()).teams.find(team => team.identifierPrefix === 'VOPS')!;
  await f.mutate('/settings/teams/' + ops.id + '/privacy', 'PUT', { isPrivate: true });
  for (const team of (await f.state()).teams) {
    for (const [category, name] of [['unstarted', 'Todo'], ['started', 'In Progress'], ['completed', 'Done']]) {
      const status = team.statuses.find(row => row.category === category)!;
      if (status.name !== name) await f.mutate('/settings/teams/' + team.id + '/statuses/' + status.id, 'PATCH', { name });
    }
    await f.mutate('/settings/teams/' + team.id + '/statuses', 'POST', { name: 'In Review', category: 'started' });
  }
  for (const name of harborlight.labels) await f.mutate('/settings/labels', 'POST', { name, color: '#234567' });
  for (const name of harborlight.projects) await f.mutate('/settings/projects', 'POST', { name, leadOperatorId: f.owner });
  const roster = structuredClone(harborlight.roster);
  // Reconcile the already installed owner through the same match the rehearsal uses.
  roster.data.users.nodes[0].email = 'owner@base.test';
  roster.data.users.nodes[0].name = 'Owner';
  const effects = async () => [await f.effects(), await count('oa_tokens'), await count('rer_mail_development_outbox')];
  const baseline = await effects();

  const teamPrefixes = { ENG: 'VENG', OPS: 'VOPS', CXS: 'VCXS' };
  const rosterCall = (fingerprint?: string) => f.call('/data/import/linear-roster', 'POST', { export: roster, teamPrefixes, fingerprint });
  expect((await request('/api/data/import/linear-roster', 'POST', { export: roster })).status).toBe(401);
  const incomplete = structuredClone(roster);
  incomplete.data.users.pageInfo.hasNextPage = true;
  expect((await f.call('/data/import/linear-roster', 'POST', { export: incomplete })).status).toBe(400);
  const preview = await rosterCall();
  expect(preview.status, await preview.clone().text()).toBe(200);
  const reviewed = await preview.json() as { fingerprint: string; people: unknown; teamMemberships: unknown };
  expect(reviewed.people).toEqual({ in: 50, carried: 48, reportedNotCarried: 2 });
  expect(reviewed.teamMemberships).toEqual({ in: 52, carried: 50, reportedNotCarried: 2 });
  expect(await count('operators')).toBe(1);
  expect((await rosterCall('0'.repeat(64))).status).toBe(409);
  const applied = await rosterCall(reviewed.fingerprint);
  expect(applied.status, await applied.clone().text()).toBe(200);
  expect(await applied.json()).toMatchObject({ created: 47, ...reviewed });
  expect(await count('operators')).toBe(48);
  expect(await (await rosterCall(reviewed.fingerprint)).json()).toMatchObject({ created: 0, ...reviewed });
  expect(await effects()).toEqual(baseline);

  const api = structuredClone(harborlight.api);
  for (const issue of api.issues) for (const subscriber of issue.subscribers.nodes) {
    if (subscriber.id === roster.data.users.nodes[0].id) subscriber.email = 'owner@base.test';
  }
  const input: ImportInput = {
    format: 'linear-api-json', source: 'harborlight', name: 'harborlight.csv', base64: b64(harborlight.csv),
    api: { name: 'harborlight.json', base64: b64(JSON.stringify(api)) }, mapping: {},
  };
  const issueReview = await f.preview(input);
  expect(issueReview.errors).toEqual([]);
  expect(issueReview.ready).toBe(true);
  expect(issueReview.omissions).toEqual(expect.arrayContaining([
    expect.objectContaining({ code: 'duplicate_source_row' }),
    expect.objectContaining({ code: 'linear_private_attachment' }),
    expect.objectContaining({ code: 'relation_outside_run' }),
    expect.objectContaining({ code: 'unresolved_assignee' }),
  ]));
  expect(issueReview.omissions.filter(row => row.code === 'unresolved_subscriber')).toHaveLength(2);
  expect(await count('issues')).toBe(0);
  const admission = await f.apply(input, issueReview);
  expect(admission.status, await admission.clone().text()).toBe(200);
  const run = await f.finish(await admission.json() as ImportJob);
  const report = await (await f.call('/data/import/runs/' + run.id + '/report')).json() as ImportReport;
  expect(report.aliasCollisions).toEqual([]);
  expect(report.totals).toMatchObject({ rowsRead: 241, issuesWritten: 240, rowsNotWritten: 1 });
  expect(report.mapping.filter(row => row.sourceId === 'ENG-2').map(row => row.identifier === null)).toEqual([false, true]);
  expect(report.effects?.counts.followers).toEqual({ planned: 120, written: 120 });
  expect(await count('issues')).toBe(240);
  expect(await count('issue_followers')).toBe(120);
  const duplicate = report.mapping.find(row => row.sourceId === 'ENG-80')!.identifier!;
  const discussion = discussionSchema.parse(await (await f.call('/issues/' + duplicate + '/discussion')).json());
  expect(discussion.links.find(row => row.name.startsWith('Duplicate of '))?.url).toMatch(/^\/app\/issues\/VENG-\d+$/);
  expect(await effects()).toEqual(baseline);
  const repeated = await f.apply(input, issueReview);
  expect((await repeated.json() as ImportJob).id).toBe(run.id);
  const changedApi = { ...input, api: { ...input.api!, base64: b64(JSON.stringify({ ...api, changed: true })) } };
  expect((await f.apply(changedApi, issueReview)).status).toBe(409);
  expect(await count('issues')).toBe(240);

  // A separate ordinary sign-in uses only the local test outbox after the zero-effects assertions above.
  const maya = await signIn(harborlight.people[1].email);
  const ren = await signIn(harborlight.people[3].email);
  expect((await request('/api/data/import/linear-roster', 'POST', { export: roster }, maya)).status).toBe(403);
  const main = report.mapping.find(row => row.sourceId === 'ENG-1')!.identifier!;
  const privateIssue = report.mapping.find(row => row.sourceId === 'OPS-1')!.identifier!;
  const follow = await request('/api/issues/' + main + '/subscription', 'GET', undefined, maya);
  expect(await follow.json()).toMatchObject({ following: true, muted: false });
  expect((await request('/api/issues/' + main, 'GET', undefined, ren)).status).toBe(200);
  expect((await request('/api/issues/' + privateIssue, 'GET', undefined, ren)).status).toBe(404);
}, 240_000);
