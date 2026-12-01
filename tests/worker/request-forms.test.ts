import { expect, it } from 'vitest';
import { requestFormSchema, requestFormsSchema } from '../../src/core/features/request-forms/schema';
import { issueDetailSchema } from '../../src/core/features/issues/ui/data';
import type { CurrentProjection } from '../../src/core/features/streams/projection';
import { setupAdministration } from './administration-fixture';
import { confirm, mailToken, request } from './base-auth-fixture';
import { beforeCommit } from './removal-interleaving';
import { finalBody, freshTarget, httpExport, stageArchive, targetCall, targetSignIn } from './http-archive-fixture';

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
}, 180000);
