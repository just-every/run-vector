import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { json, severityDefinitions, severityOf, severityValues } from './custom-fields-journey'
import { severityArchive, severityWriters } from './custom-fields-writers'
import { roleWorkspace } from './role-fixture'

it('[FIELD-001 FIELD-002 ISSUE-023 ROLE-001 ROLE-009] a team Severity field is defined by its team owners, set through the browser door, /api/v1, templates and the agent tool, refuses other values, renames without moving stored identity, copies by destination and survives an archive round-trip', async () => {
  const w = await roleWorkspace()
  const fields = await severityDefinitions(w)
  const values = await severityValues(w, fields)
  const { owner, member } = w.people
  const hiddenField = severityOf(await w.state(), fields.hidden, 'Hidden severity')
  const hidden = await json(owner.call('/issues', 'POST', { title: 'Private bench work', teamId: fields.hidden,
    customFields: { [hiddenField.id]: hiddenField.options[1]!.id } }), 201)
  await json(owner.call('/issues', 'POST', { title: 'Major change without a field', teamId: w.team.id }), 201)
  const list = await json(member.call('/issues'))
  expect(list.issues.map((row: { id: string }) => row.id)).not.toContain(hidden.id)
  expect(list.issues.find((row: { id: string }) => row.id === values.issue.id).fieldValues)
    .toEqual([{ id: fields.severity.id, name: 'Severity', value: 'Major' }])
  expect((await json(owner.call('/search?q=field:Major'))).issues.map((row: { id: string }) => row.id))
    .toEqual(expect.arrayContaining([values.issue.id, hidden.id]))
  expect((await json(member.call('/search?q=field:major'))).issues.map((row: { id: string }) => row.id))
    .toEqual([values.issue.id])
  expect((await json(member.call('/search?q=field:Maj'))).issues).toEqual([])
  const created = await severityWriters(w, fields.severity, fields.other, values.issue, values.legacy)

  // Portable rows can retain textual IDs that the native generator would not
  // produce. The literal key and a nested property with the same path coexist.
  const dottedId = 'robot.platform'
  const optionId = 'lift'
  const timestamp = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO custom_field_definitions(id,workspace_id,team_id,name,type,created_at,updated_at)
      SELECT ?,workspace_id,id,?,'single_select',?,? FROM teams WHERE id=?`)
      .bind(dottedId, 'Robot platform', timestamp, timestamp, w.team.id),
    env.DB.prepare('INSERT INTO custom_field_options(id,field_id,name,position,created_at,updated_at) VALUES(?,?,?,0,?,?)')
      .bind(optionId, dottedId, 'Pallet lift', timestamp, timestamp),
  ])
  const stored = await json(owner.call('/issues', 'POST', { title: 'Dotted field identity', teamId: w.team.id,
    customFields: { [dottedId]: optionId, robot: { platform: 'legacy' } } }), 201)
  expect((await json(member.call('/issues?q=Dotted'))).issues[0].fieldValues)
    .toEqual([{ id: dottedId, name: 'Robot platform', value: 'Pallet lift' }])
  expect((await json(member.call('/search?q=field:Pallet%20lift'))).issues.map((row: { id: string }) => row.id))
    .toEqual([stored.id])
  await severityArchive(w, [values.issue.id, created.id, stored.id])
}, 240_000)
