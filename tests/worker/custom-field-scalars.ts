import { expect } from 'vitest'
import type { CustomField } from '../../src/core/features/custom-fields/schema'
import { json, refused } from './custom-fields-journey'
import { resetLimits, type roleWorkspace } from './role-fixture'

export async function scalarFieldValues(w: Awaited<ReturnType<typeof roleWorkspace>>, otherTeamId: string) {
  const { admin, lead, member } = w.people
  const teamId = w.team.id
  const settings = `/settings/teams/${teamId}/custom-fields`
  const textInput = { name: 'Supplier reference', type: 'text' }
  const numberInput = { name: 'Weight', type: 'number', unit: ' kg ' }
  const definition = (state: { teams: { id: string; customFields: CustomField[] }[] }, name: string) =>
    state.teams.find(team => team.id === teamId)!.customFields.find(field => field.name === name)!

  await refused(() => member.call(settings, 'POST', numberInput), 403, 'member defines numeric field')
  await refused(() => lead.call(settings, 'POST', { ...textInput, unit: 'kg' }), 400, 'unit on a text field')
  const text = definition(await json(lead.call(settings, 'POST', textInput)), textInput.name)
  const number = definition(await json(admin.call(settings, 'POST', numberInput)), numberInput.name)
  expect(text).toMatchObject({ type: 'text', unit: null, options: [] })
  expect(number).toMatchObject({ type: 'number', unit: 'kg', options: [] })
  await refused(() => lead.call(`${settings}/${number.id}`, 'PATCH', {
    expectedVersion: number.version, options: [{ name: 'Heavy' }],
  }), 400, 'options on a numeric field')

  const legacy = { legacy: [true, 7] }
  const create = (inputTeam: string, customFields: object) => member.api('/issues', 'POST', {
    title: 'Track the sample weight', teamId: inputTeam, customFields,
  })
  await refused(() => create(teamId, { [number.id]: true }), 400, 'boolean at issue creation')
  const issue = await json(create(teamId, { ...legacy, [number.id]: 0 }), 201)
  expect(issue.customFields).toEqual({ ...legacy, [number.id]: 0 })
  expect(issue.fields).toEqual(expect.arrayContaining([text, number]))
  const path = `/issues/${issue.identifier}`
  const values = { ...legacy, [text.id]: 'Batch 08-A', [number.id]: -12.375 }
  let version = issue.version
  const patch = (send: typeof member.call, customFields: object) =>
    send(path, 'PATCH', { expectedVersion: version, customFields })
  const updated = await json(patch(member.call, values))
  version = updated.version
  expect(updated.customFields).toEqual(values)
  await refused(() => patch(member.call, { ...values, [text.id]: 42, [number.id]: 5.5 }), 400, 'invalid text alongside a valid number change')
  await refused(() => patch(member.api, { ...values, [text.id]: 'Changed', [number.id]: '12.375' }), 400, 'numeric string alongside a valid text change')
  expect((await json(member.api(path))).customFields).toEqual(values)

  const otherIssue = await json(create(otherTeamId, {}), 201)
  expect(otherIssue.fields.map((field: CustomField) => field.id)).not.toContain(text.id)
  expect(otherIssue.fields.map((field: CustomField) => field.id)).not.toContain(number.id)
  await refused(() => member.call(`/issues/${otherIssue.identifier}`, 'PATCH', {
    expectedVersion: otherIssue.version, customFields: { [number.id]: 3.5 },
  }), 400, 'number field from another team')

  const copy = (destination?: string) => admin.call(`${path}/copy`, 'POST', { expectedVersion: version, teamId: destination })
  const sameTeam = await json(copy(), 201)
  expect(sameTeam.issue.customFields).toEqual(values)
  const crossTeam = await json(copy(otherTeamId), 201)
  expect(crossTeam.issue.customFields).toEqual(legacy)
  expect(crossTeam.droppedValues).toEqual(expect.arrayContaining([
    expect.objectContaining({ field: `customFields.${text.id}`, value: values[text.id] }),
    expect.objectContaining({ field: `customFields.${number.id}`, value: values[number.id] }),
  ]))
  const cleared = await json(patch(member.api, { ...legacy, [text.id]: null, [number.id]: null }))
  expect(cleared.customFields).toEqual(legacy)
  expect((await json(member.call(path))).customFields).toEqual(legacy)
  await resetLimits()
  return sameTeam.issue.id as string
}
