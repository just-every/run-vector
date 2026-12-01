import { expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { Hono } from 'hono';
import { createApiApp } from '../../src/core/app/api';
import { requestFormSchema, requestFormsSchema } from '../../src/core/features/request-forms/schema';
import { issueDetailSchema } from '../../src/core/features/issues/ui/data';
import type { CurrentProjection } from '../../src/core/features/streams/projection';
import { setupAdministration } from './administration-fixture';
import { bindings, confirm, mailToken, origin, request } from './base-auth-fixture';
import { beforeCommit } from './removal-interleaving';
import { archiveRows, finalBody, freshTarget, httpExport, stageArchive, targetCall, targetSignIn } from './http-archive-fixture';
import { roleWorkspace, snapshot } from './role-fixture';

it('[TRIAGE-004] team request forms admit invited Guests, require answers and retain the submitted version in Current', async () => {
  const { call, cookie, initial, mutate } = await setupAdministration();
  const { id: teamId } = initial.teams[0];
  const outside = (await mutate('/settings/teams', 'POST', {
    name: 'Operations', identifierPrefix: 'OPS',
  })).teams.find(team => team.identifierPrefix === 'OPS')!;
  const settings = `/settings/teams/${teamId}/request-forms`;
  const definition = {
    name: 'Bug report', helpText: 'Describe the impact on your work.',
    descriptionTemplate: '## Steps to reproduce',
    fields: [
      { label: 'Severity', helpText: 'How much work is blocked?', required: true },
      { label: 'Browser', helpText: '', required: false },
    ],
    published: false,
  };
  const response = await call(settings, 'POST', definition);
  expect(response.status, await response.clone().text()).toBe(201);
  const draft = requestFormSchema.parse(await response.json());
  const edit = `${settings}/${draft.id}`;
  const email = 'requester@example.test';
  expect((await call('/settings/operators/invite', 'POST', {
    email, displayName: 'Requester', role: 'guest', teamIds: [teamId],
  })).status).toBe(202);
  const guest = await confirm(await mailToken(email));
  const asGuest = (path: string, method = 'GET', input?: unknown) =>
    request('/api' + path, method, input, guest);
  const forms = async () => requestFormsSchema.parse(await (await asGuest('/intake/forms')).json());
  expect(await forms()).toEqual([]);
  expect((await asGuest(settings)).status).toBe(403);
  expect((await asGuest(settings, 'POST', definition)).status).toBe(403);
  expect((await asGuest(edit, 'PUT', { ...definition, published: true, expectedVersion: draft.version })).status).toBe(403);

  const published = { ...definition, published: true };
  const saved = await call(edit, 'PUT', { ...published, expectedVersion: draft.version });
  expect(saved.status, await saved.clone().text()).toBe(200);
  const form = requestFormSchema.parse(await saved.json());
  const other = await call(`/settings/teams/${outside.id}/request-forms`, 'POST', published);
  expect(other.status).toBe(201);
  const outsideForm = requestFormSchema.parse(await other.json());
  expect(await forms()).toEqual([form]);

  const queued = async () => {
    const response = await call('/current');
    expect(response.status).toBe(200);
    return (await response.json() as CurrentProjection).sections['needs-decision'];
  };
  const answer = { label: 'Severity', value: 'Blocks checkout' };
  const selection = { id: form.id, version: form.version, answers: [answer] };
  const submission = { teamId, title: 'Checkout hangs after payment', requestForm: selection };
  expect((await asGuest('/intake', 'POST', {
    ...submission, teamId: outside.id, requestForm: { ...selection, id: outsideForm.id, version: outsideForm.version },
  })).status).toBe(404);
  expect((await asGuest('/intake', 'POST', {
    ...submission, requestForm: { ...selection, id: outsideForm.id, version: outsideForm.version },
  })).status).toBe(404);
  for (const answers of [[], [{ ...answer, value: '  ' }], [answer, { label: 'Unknown', value: 'Unexpected' }]]) {
    expect((await asGuest('/intake', 'POST', { ...submission, requestForm: { ...selection, answers } })).status).toBe(400);
  }
  expect(await queued()).toEqual([]);
  const created = await asGuest('/intake', 'POST', submission);
  expect(created.status, await created.clone().text()).toBe(201);
  const issue = issueDetailSchema.parse(await created.json());
  expect(issue.status.category).toBe('intake');
  expect(issue.description).toBe(definition.descriptionTemplate);
  expect((await queued()).map(row => row.identifier)).toEqual([issue.identifier]);

  const change = { ...published, name: 'Incident report', fields: [], expectedVersion: form.version };
  const racing = beforeCommit(sql => /INSERT INTO issues/i.test(sql), async () => {
    expect((await call(edit, 'PUT', change)).status).toBe(200);
  });
  const raced = await request('/api/intake', 'POST', submission, guest, { DB: racing });
  expect(raced.status, await raced.clone().text()).toBe(409);
  expect((await asGuest('/intake', 'POST', submission)).status).toBe(409);
  expect((await queued()).map(row => row.identifier)).toEqual([issue.identifier]);

  const current = issueDetailSchema.parse(await (await call('/issues/' + issue.identifier)).json());
  expect(current.evidence[0].requestForm).toEqual({
    id: form.id, version: form.version, name: definition.name, answers: [answer],
  });
  const latest = (await forms())[0];
  const unpublished = await call(edit, 'PUT', { ...published, published: false, expectedVersion: latest.version });
  expect(unpublished.status).toBe(200);
  expect(await forms()).toEqual([]);
  expect((await asGuest('/intake', 'POST', { ...submission, requestForm: { ...selection, version: latest.version } })).status).toBe(404);

  const savedForm = requestFormSchema.parse(await unpublished.json());
  const archive = await httpExport(call);
  const target = await freshTarget();
  const job = await stageArchive(archive, target);
  const finalized = await targetCall('/api/portability/imports/' + job + '/finalize', 'POST', finalBody(archive), target);
  expect(finalized.status, await finalized.clone().text()).toBe(200);
  const owner = await targetSignIn();
  const restoredForms = await targetCall('/api' + settings, 'GET', undefined, owner);
  expect(restoredForms.status).toBe(200);
  expect(requestFormsSchema.parse(await restoredForms.json())).toEqual([savedForm]);
  const restoredIssue = await targetCall('/api/issues/' + issue.identifier, 'GET', undefined, owner);
  expect(restoredIssue.status).toBe(200);
  expect(issueDetailSchema.parse(await restoredIssue.json()).evidence[0].requestForm).toEqual(current.evidence[0].requestForm);
  const reexport = await httpExport((path, method, body) => targetCall('/api' + path, method, body, owner));
  for (const table of ['team_request_forms', 'evidence_revisions'])
    expect(archiveRows(reexport, table)).toEqual(archiveRows(archive, table));
}, 180000);

it('[TRIAGE-004 ROLE-009] management follows the current team permission and stays inside the workspace', async () => {
  const w = await roleWorkspace();
  const settings = `/settings/teams/${w.team.id}/request-forms`;
  const input = {
    name: 'Access request', helpText: 'Name the resource.', descriptionTemplate: '## Reason',
    fields: [{ label: 'Resource', helpText: '', required: true }], published: true,
  };
  const submitted = await w.lead.call(settings, 'POST', input);
  expect(submitted.status).toBe(201);
  const form = requestFormSchema.parse(await submitted.json());
  const edit = `${settings}/${form.id}`;
  const refused = async (actor: typeof w.member) => {
    const tables = ['team_request_forms', 'audit_records', 'administration_audit_details'];
    const before = await snapshot(tables);
    expect((await actor.call(settings)).status).toBe(403);
    expect((await actor.call(settings, 'POST', input)).status).toBe(403);
    expect((await actor.call(edit, 'PUT', { ...input, expectedVersion: form.version })).status).toBe(403);
    expect(await snapshot(tables)).toEqual(before);
  };
  await refused(w.member);
  const permissions = `/settings/teams/${w.team.id}/permissions`;
  expect((await w.lead.call(permissions, 'PUT', { settings: 'all_members', planning: 'team_owners' })).status).toBe(200);
  await refused(w.guest);
  expect((await w.member.call(settings)).status).toBe(200);
  expect((await w.member.call(edit, 'PUT', { ...input, expectedVersion: form.version })).status).toBe(200);
  expect((await w.member.call(settings, 'POST', input)).status).toBe(201);
  expect((await w.admin.call(settings, 'POST', input)).status).toBe(201);
  expect((await w.lead.call(permissions, 'PUT', { settings: 'team_owners', planning: 'team_owners' })).status).toBe(200);
  await refused(w.member);

  const foreignWorkspace = '01K00000000000000000000110';
  const foreignTeam = '01K00000000000000000000111';
  const foreignForm = '01K00000000000000000000112';
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) SELECT ?,'Other workspace',timezone,created_at,updated_at FROM workspace_settings LIMIT 1").bind(foreignWorkspace),
    env.DB.prepare("INSERT INTO teams(id,workspace_id,name,identifier_prefix,created_at,updated_at) SELECT ?,?,'Other team','OTHER',created_at,updated_at FROM teams WHERE id=?").bind(foreignTeam, foreignWorkspace, w.team.id),
    env.DB.prepare("INSERT INTO team_request_forms SELECT ?,?,name,help_text,description_template,fields_json,published,version,created_at,updated_at FROM team_request_forms WHERE id=?").bind(foreignForm, foreignTeam, form.id),
  ]);
  // Bootstrap rejects a second workspace. Exercise the native router's own
  // session and workspace fences against this synthetic database.
  const router = new Hono().route('/api', createApiApp());
  const local = (path: string, method = 'GET', body?: unknown) => router.request(origin + '/api' + path, {
    method,
    headers: { cookie: w.cookie, host: new URL(origin).host, Origin: origin, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, bindings);
  const listed = await local('/intake/forms');
  expect(listed.status, await listed.clone().text()).toBe(200);
  const published = requestFormsSchema.parse(await listed.json());
  expect(published.filter(row => row.teamId === w.team.id)).toHaveLength(3);
  expect(published.some(row => row.id === foreignForm)).toBe(false);
  const foreignSettings = `/settings/teams/${foreignTeam}/request-forms`;
  const tables = ['team_request_forms', 'audit_records', 'administration_audit_details', 'issues', 'evidence_revisions'];
  const before = await snapshot(tables);
  expect((await local(foreignSettings)).status).toBe(404);
  expect((await local(foreignSettings, 'POST', input)).status).toBe(404);
  expect((await local(`${foreignSettings}/${foreignForm}`, 'PUT', { ...input, expectedVersion: 2 })).status).toBe(404);
  expect((await local('/intake', 'POST', {
    teamId: foreignTeam, title: 'Foreign request',
    requestForm: { id: foreignForm, version: 2, answers: [{ label: 'Resource', value: 'Project' }] },
  })).status).toBe(404);
  expect(await snapshot(tables)).toEqual(before);
}, 120000);
