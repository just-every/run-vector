import { env } from 'cloudflare:workers';
import { expect, test } from 'vitest';
import { issueListSchema } from '../../src/core/features/issues/list-schema';
import { savedViewSchema } from '../../src/core/features/views/schema';
import { request } from './base-auth-fixture';
import { collaborationFixture, count } from './collaboration-fixture';
import { json } from './custom-fields-journey';

test('FIELD-002 saved Severity filters and full group counts follow option IDs after rename', async () => {
  const f = await collaborationFixture();
  const team = f.initial.teams[0]!;
  const other = (await f.mutate('/settings/teams', 'POST', {
    name: 'Private field team', identifierPrefix: 'PFLD', isPrivate: true,
  })).teams.find((entry) => entry.identifierPrefix === 'PFLD')!;
  const define = async (teamId: string) => (await f.mutate(`/settings/teams/${teamId}/custom-fields`, 'POST', {
    name: 'Severity', type: 'single_select', options: [{ name: 'Major' }, { name: 'Critical' }, { name: 'Minor' }],
  })).teams.find((entry) => entry.id === teamId)!.customFields[0]!;
  const severity = await define(team.id), hidden = await define(other.id);
  const [major, critical, minor] = severity.options;
  const marker = 'FIELD-002 severity fixture';
  const makeIssue = (index: number, option?: string) => f.create({
    title: `${marker} ${index}`, customFields: option ? { [severity.id]: option } : {},
  });
  const expected = [];
  for (let index = 0; index < 51; index++) expected.push(await makeIssue(index, major.id));
  expected.push(await makeIssue(51, critical.id));
  const excluded = await makeIssue(52, minor.id), unset = await makeIssue(53);
  const privateIssue = await f.create({
    title: `${marker} private`, teamId: other.id, customFields: { [hidden.id]: hidden.options[0].id },
  });
  const query = {
    q: marker, customField: severity.id, customFieldOperator: 'any_of',
    customFieldOptions: [major.id, critical.id].join(','), grouping: `field:${severity.id}`,
  };
  const list = async (params: URLSearchParams | Record<string, string>, cookie = f.bobCookie) =>
    issueListSchema.parse(await f.data(cookie, '/issues?' + new URLSearchParams(params)));
  const pageParams = (revision: string) => ({ ...query, offset: '50', revision });
  const identifiers = (issues: { identifier: string }[]) => issues.map((issue) => issue.identifier).sort();
  const first = await list(query);
  const second = await list(pageParams(first.revision));
  expect(first.total).toBe(52);
  expect(first.issues).toHaveLength(50);
  expect(identifiers([...first.issues, ...second.issues])).toEqual(identifiers(expected));
  expect(first.allGroups).toEqual([
    { key: major.id, name: 'Major', count: 51 }, { key: critical.id, name: 'Critical', count: 1 },
  ]);
  expect(second.allGroups).toEqual(first.allGroups);
  expect(first.issues.every((issue) => issue.groupKey === major.id)).toBe(true);
  const view = savedViewSchema.parse(await json(f.any(f.bobCookie, '/views', 'POST', {
    name: 'Severity view', query, isShared: true,
  }), 201));
  expect(view.query).toMatchObject(query);
  expect(await json(f.any(f.bobCookie, '/preferences/issues', 'PUT', {
    filters: { q: marker, customField: severity.id, customFieldOperator: 'any_of', customFieldOptions: query.customFieldOptions },
    grouping: query.grouping,
  }))).toMatchObject({ grouping: query.grouping, filters: { customFieldOptions: query.customFieldOptions } });

  await f.mutate(`/settings/teams/${team.id}/custom-fields/${severity.id}`, 'PATCH', {
    expectedVersion: severity.version, options: severity.options.map((option) => option.id === major.id ? { ...option, name: 'Serious' } : option),
  });
  const stale = await f.any(f.bobCookie, '/issues?' + new URLSearchParams(pageParams(first.revision)));
  expect(stale.status).toBe(409);
  const reopened = savedViewSchema.parse(await f.data(f.caraCookie, `/views/${view.id}`));
  expect(reopened).toEqual(view);
  const after = await list(new URLSearchParams(Object.entries(reopened.query).map(([key, value]) => [key, String(value)])), f.caraCookie);
  const last = await list(pageParams(after.revision), f.caraCookie);
  expect(identifiers([...after.issues, ...last.issues])).toEqual(identifiers(expected));
  expect(after.allGroups).toEqual([
    { key: major.id, name: 'Serious', count: 51 }, { key: critical.id, name: 'Critical', count: 1 },
  ]);
  expect(last.allGroups).toEqual(after.allGroups);
  expect((await list({ ...query, customFieldOperator: 'is', customFieldOptions: critical.id })).issues.map((issue) => issue.identifier))
    .toEqual([expected[51].identifier]);
  const negative = await list({ ...query, customFieldOperator: 'is_not', customFieldOptions: major.id });
  expect(identifiers(negative.issues)).toEqual(identifiers([expected[51], excluded, unset]));
  expect(negative.allGroups).toContainEqual({ key: 'none', name: 'No value', count: 1 });
  const forged = await list({ ...query, customFieldOperator: 'is_not', customFieldOptions: hidden.options[0].id });
  expect(forged.total).toBe(0);
  expect((await f.any(f.bobCookie, '/issues?' + new URLSearchParams({ ...query, grouping: 'field:Severity' }))).status).toBe(400);
  expect((await f.any(f.bobCookie, '/issues?' + new URLSearchParams({ ...query, customFieldOperator: 'is' }))).status).toBe(400);

  const privateQuery = { q: marker, grouping: `field:${hidden.id}` };
  const privateView = savedViewSchema.parse(await json(f.call('/views', 'POST', {
    name: 'Private team severity', query: privateQuery, isShared: true,
  }), 201));
  expect((await list(privateQuery)).allGroups).toEqual([]);
  expect((await f.any(f.bobCookie, `/views/${privateView.id}`)).status).toBe(404);
  expect((await f.any(f.bobCookie, '/views', 'POST', { name: 'Hidden field', query: privateQuery })).status).toBe(404);
  const membership = `/settings/teams/${other.id}/members/${f.bob}`;
  await f.mutate(membership, 'PUT', { role: 'member' });
  expect((await f.data(f.bobCookie, `/views/${privateView.id}`)).id).toBe(privateView.id);
  expect(identifiers((await list(privateQuery)).issues)).toEqual([privateIssue.identifier]);
  let checkedFields = false, withdrawn = false;
  const db = new Proxy(env.DB, {
    get(target, key) {
      if (key === 'prepare') return (sql: string) => {
        if (sql.includes('SELECT count(*) n FROM custom_field_definitions d')) checkedFields = true;
        return target.prepare(sql);
      };
      if (key === 'batch') return async (statements: D1PreparedStatement[]) => {
        if (checkedFields && !withdrawn) {
          await f.mutate(membership, 'DELETE');
          withdrawn = true;
        }
        return target.batch(statements);
      };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  // Withdraw after the service's field check, immediately before its write batch.
  const declined = await request('/api/views', 'POST', { name: 'Withdrawn field view', query: privateQuery }, f.bobCookie, { DB: db });
  expect(withdrawn).toBe(true);
  expect(declined.status).toBe(404);
  expect(await count('saved_views', 'owner_operator_id=? AND name=?', [f.bob, 'Withdrawn field view'])).toBe(0);
  expect((await list(privateQuery)).allGroups).toEqual([]);
  expect((await f.any(f.bobCookie, `/views/${privateView.id}`)).status).toBe(404);
}, 120_000);
