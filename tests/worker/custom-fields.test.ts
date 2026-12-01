import { it } from 'vitest'
import { json, severityDefinitions, severityValues } from './custom-fields-journey'
import { severityArchive, severityWriters } from './custom-fields-writers'
import { roleWorkspace } from './role-fixture'

it('[FIELD-001 ISSUE-023 ROLE-001 ROLE-009] a team Severity field is defined by its team owners, set through the browser door, /api/v1, templates and the agent tool, refuses other values, renames without moving stored identity, copies by destination and survives an archive round-trip', async () => {
  const w = await roleWorkspace()
  const fields = await severityDefinitions(w)
  const values = await severityValues(w, fields)
  const created = await severityWriters(w, fields.severity, fields.other, values.issue, values.legacy)
  const expected = w.team.issueTypes
  const settings = { enabled: true, types: expected.types.map(type => type.key === 'bug'
    ? { ...type, requiredFieldIds: [fields.severity.id] } : type) }
  const { owner } = w.people
  await json(owner.call(`/settings/teams/${w.team.id}/issue-types`, 'PATCH', { expected, settings }))
  await json(owner.call('/issues/' + values.issue.identifier, 'PATCH', { expectedVersion: values.issue.version, issueType: 'bug' }))
  await severityArchive(w, [values.issue.id, created.id], values.issue.id, settings)
}, 240_000)
