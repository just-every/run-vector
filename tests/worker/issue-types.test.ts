import { Buffer } from 'node:buffer'
import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { contractTitle } from '../contract-tags'
import { json, severityOf } from './custom-fields-journey'
import { roleWorkspace, resetLimits } from './role-fixture'
import type { ImportInput, ImportPreview } from '../../src/core/features/data/import/types'
import type { ImportReport } from '../../src/core/features/data/import/report'
import type { IssueListData } from '../../src/core/features/issues/list-schema'
import { createUlid } from '../../src/core/shared/ids'
import { createApiApp } from '../../src/core/app/api'
import { bindings, origin } from './base-auth-fixture'

it(contractTitle('ISSUE-021', 'team issue types require Severity, group the list and explicitly map Jira types'), async () => {
  const { team, people: { owner, member }, initial } = await roleWorkspace()
  const path = `/settings/teams/${team.id}/issue-types`
  const settingsAfterField = await json(owner.call(`/settings/teams/${team.id}/custom-fields`, 'POST', {
    name: 'Severity', type: 'single_select', options: [{ name: 'Major' }],
  }))
  const severity = severityOf(settingsAfterField, team.id)
  const fields = { [severity.id]: severity.options[0]!.id }
  const expected = team.issueTypes
  const settings = {
    enabled: true,
    types: expected.types.map(type => type.key === 'bug' ? { ...type, requiredFieldIds: [severity.id] } :
      type.key === 'feature' ? { ...type, name: 'Enhancement' } : type),
  }
  const create = (title: string, issueType?: string, customFields?: Record<string, string>, teamId = team.id) =>
    owner.call('/issues', 'POST', { title, teamId, issueType, customFields })
  await json(create('Legacy issue'), 201)
  await json(create('Disabled typed issue', 'bug', fields), 400)
  await json(member.call(path, 'PATCH', { expected, settings }), 403)
  await json(owner.call(path, 'PATCH', { expected, settings }))
  await json(owner.call(path, 'PATCH', { expected, settings }), 409)
  await json(create('Other team issue', 'feature', undefined, initial.teams[0]!.id), 400)
  const missing = await json(create('Invalid Bug', 'bug'), 400)
  expect(missing.message).toMatch(/Bug.*Severity/)
  const bug = await json(create('Native Bug', 'bug', fields), 201)
  const feature = await json(member.api('/issues', 'POST', { title: 'Native feature', teamId: team.id, issueType: 'feature' }), 201)
  const issuePath = '/issues/' + bug.identifier
  const cleared = await json(owner.call(issuePath, 'PATCH', { expectedVersion: bug.version, customFields: {} }), 400)
  expect(cleared.message).toMatch(/Bug.*Severity/)
  expect(await json(owner.call(issuePath))).toMatchObject({ issueType: 'bug', customFields: fields, version: bug.version })
  const changed = await json(owner.call('/issues/' + feature.identifier, 'PATCH', {
    expectedVersion: feature.version, issueType: 'task',
  }))
  expect(changed).toMatchObject({ issueType: 'task', activity: expect.arrayContaining([
    expect.objectContaining({ kind: 'issue.updated', previousValue: { issueType: 'feature' }, nextValue: { issueType: 'task' } }),
  ]) })

  await resetLimits()
  const input: ImportInput = {
    format: 'jira-csv', name: 'issue-types.csv', source: 'jira-issue-types',
    base64: Buffer.from('Issue id,Issue key,Summary,Issue Type,Status,Custom field (Severity)\n100,TYPE-1,Jira Story,Story,Open,\n101,TYPE-2,Jira Bug,Bug,Open,Original severity\n').toString('base64'),
    mapping: {}, defaults: { team: team.id },
    references: { status: { Open: team.statuses.find(status => status.category === 'unstarted')!.id } },
    jira: { issueTypes: { Story: { type: 'feature' }, Bug: { type: 'bug' } } },
  }
  const preview = (value: ImportInput): Promise<ImportPreview> => json(owner.call('/data/import/preview', 'POST', value))
  const invalid = await preview(input)
  expect(invalid.ready).toBe(false)
  expect(invalid.errors).toContainEqual(expect.objectContaining({ sourceKey: 'TYPE-2', message: expect.stringMatching(/Bug.*Severity/) }))
  const completeInput: ImportInput = { ...input, jira: { issueTypes: { ...input.jira!.issueTypes, Bug: { type: 'bug', customFields: fields } } } }
  const badLabel = await preview({ ...completeInput, base64: Buffer.from(
    'Issue id,Issue key,Summary,Issue Type,Status,Labels\n100,TYPE-1,Jira Story,Story,Open,unknown-label\n',
  ).toString('base64') })
  expect(badLabel.ready).toBe(false)
  expect(badLabel.jiraReview!.concepts.find(concept => concept.name === 'labels')!.occurrences)
    .toEqual([expect.objectContaining({ action: 'error', value: 'unknown-label' })])
  expect(badLabel.jiraReview!.concepts.find(concept => concept.name === 'issue type')!.occurrences)
    .toEqual([expect.objectContaining({ action: 'planned', value: 'Story' })])

  const review = await preview(completeInput)
  expect(review.errors).toEqual([])
  expect(review.omissions).toEqual([expect.objectContaining({ field: 'Custom field (Severity) [column 6]', sourceKey: 'TYPE-2', value: 'Original severity' })])
  expect(review.ready).toBe(true)
  const apply = (acknowledgeOmissions: boolean) => owner.call('/data/import/apply', 'POST', {
    input: { ...completeInput, effectiveAt: review.effectiveAt }, reviewedFingerprint: review.fingerprint,
    operationKey: 'jira-issue-types', acknowledgeOmissions,
  })
  expect(await json(apply(false), 400)).toMatchObject({ error: 'import_omissions_unreviewed' })
  let run = await json(apply(true))
  if (run.state !== 'completed') run = await json(owner.call('/data/import/runs/' + run.id + '/resume', 'POST', {}))
  expect(run.state).toBe('completed')
  const report: ImportReport = await json(owner.call('/data/import/runs/' + run.id + '/report'))
  expect(report.jiraReview).toEqual(review.jiraReview)
  expect(report.omitted).toEqual([expect.objectContaining({ field: 'Custom field (Severity) [column 6]', count: 1, rows: [3] })])
  const originals = await json(owner.call('/data/import/runs/' + run.id + '/originals'))
  expect(originals[0].original.base64).toBe(completeInput.base64)
  expect(await json(owner.call('/issues/TYPE-1'))).toMatchObject({ issueType: 'feature' })
  expect(await json(owner.call('/issues/TYPE-2'))).toMatchObject({ issueType: 'bug', customFields: fields })

  const list = (grouping = 'type'): Promise<IssueListData> => json(owner.call('/issues?' + new URLSearchParams({ team: team.id, grouping })))
  const grouped = await list()
  expect(grouped.total).toBe(5)
  const titles = Object.fromEntries(grouped.groups.map(group => [
    group.name, grouped.issues.filter(issue => issue.groupKey === group.key).map(issue => issue.title).sort(),
  ]))
  expect(titles).toEqual({ Bug: ['Jira Bug', 'Native Bug'], Enhancement: ['Jira Story'], Task: ['Native feature'], 'No type': ['Legacy issue'] })
  const disabled = { ...settings, enabled: false }
  await json(owner.call(path, 'PATCH', { expected: settings, settings: disabled }))
  expect(await json(owner.call(issuePath))).toMatchObject({ issueType: null, lastIssueType: { key: 'bug', name: 'Bug' }, version: bug.version })
  expect((await list()).groups).toEqual([{ key: 'none', name: 'No type', count: 5 }])
  await json(owner.call(path, 'PATCH', { expected: disabled, settings }))
  expect(await json(owner.call(issuePath))).toMatchObject({ issueType: 'bug', version: bug.version })
  const rollback = await json(owner.call('/data/import/runs/' + run.id + '/rollback', 'POST', { confirmed: true }))
  expect(rollback.state).toBe('rolled_back')
  expect((await list()).total).toBe(3)

  const copy = (teamId: string) => json(owner.call(issuePath + '/copy', 'POST', { expectedVersion: bug.version, teamId }), 201)
  expect((await copy(team.id)).issue).toMatchObject({ issueType: 'bug', customFields: fields })
  const destination = initial.teams[0]!
  expect((await copy(destination.id)).issue).toMatchObject({ issueType: null })
  const moved = await owner.call(issuePath + '/team', 'POST', {
    teamId: destination.id, statusId: destination.statuses.find(status => status.category === 'backlog')!.id,
    expectedVersion: bug.version,
  })
  expect(await json(moved)).toMatchObject({ team: { id: destination.id }, issueType: null })
  const undo = JSON.parse(moved.headers.get('x-vector-undo')!)
  await json(owner.call('/issues/undo', 'POST', { actionId: undo.actionId }))
  expect(await json(owner.call(issuePath))).toMatchObject({ team: { id: team.id }, issueType: 'bug', customFields: fields })

  await resetLimits()
  const foreign = (await json(owner.call('/settings/teams', 'POST', { name: 'Foreign fixture', identifierPrefix: 'FRTYPE' })))
    .teams.find((entry: { name: string }) => entry.name === 'Foreign fixture')
  const foreignPath = `/settings/teams/${foreign.id}/issue-types`
  const foreignSettings = { enabled: true, types: expected.types.map(type => type.key === 'feature'
    ? { ...type, name: 'Foreign feature name' } : type) }
  await json(owner.call(foreignPath, 'PATCH', { expected, settings: foreignSettings }))
  const foreignIssue = await json(create('Foreign typed issue', 'feature', undefined, foreign.id), 201)
  const foreignWorkspace = createUlid(new Date())
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES(?,'Foreign workspace','UTC','now','now')").bind(foreignWorkspace),
    env.DB.prepare('UPDATE teams SET workspace_id=? WHERE id=?').bind(foreignWorkspace, foreign.id),
  ])
  // The install bootstrap refuses a database with two workspaces. Exercise the
  // mounted API's own admission against the synthetic second workspace.
  const api = createApiApp()
  const scoped = (path: string, method = 'GET', body?: unknown) => api.request(origin + path, {
    method, headers: { Host: new URL(origin).host, Origin: origin, Cookie: owner.cookie, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }, bindings)
  await json(scoped('/issues/' + foreignIssue.identifier), 404)
  await json(scoped(foreignPath, 'PATCH', { expected: foreignSettings, settings: expected }), 404)
  const crossWorkspace = await json(scoped('/issues?grouping=type')) as IssueListData
  expect(crossWorkspace.issues.map(issue => issue.identifier)).not.toContain(foreignIssue.identifier)
  expect(crossWorkspace.allGroups.map(group => group.name)).not.toContain('Foreign feature name')
  const foreignReview = await json(scoped('/data/import/preview', 'POST', { ...completeInput, defaults: { team: foreign.id } })) as ImportPreview
  expect(foreignReview.ready).toBe(false)
  expect(foreignReview.errors).toContainEqual(expect.objectContaining({ field: 'team', code: 'invalid_field' }))
}, 120_000)
