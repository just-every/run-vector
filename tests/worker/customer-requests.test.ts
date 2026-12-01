import { expect, it } from 'vitest'
import type { RequestList } from '../../src/core/features/customers/request-schema'
import type { Customer } from '../../src/core/features/customers/schema'
import { roleWorkspace, snapshot } from './role-fixture'

async function result<T = unknown>(response: Response, status = 200) {
  expect(response.status, await response.clone().text()).toBe(status)
  return response.json() as Promise<T>
}

it('[CUST-008] native requests fence private work and commit one move with its activity', async () => {
  const { owner, people, team, mutate, create } = await roleWorkspace()
  const { member, guest } = people
  const privateName = 'Private customer work'
  const { teams } = await mutate('/settings/teams', 'POST', { name: privateName, identifierPrefix: 'CRPRIV', isPrivate: true })
  const privateTeam = teams.find(item => item.name === privateName)!
  const privateIssue = await create({ title: 'Private issue title', teamId: privateTeam.id })
  const first = await create({ teamId: team.id })
  const second = await create({ teamId: team.id })
  const projectName = 'Request destination project'
  const { projects } = await mutate('/settings/projects', 'POST', { name: projectName, leadOperatorId: owner })
  const project = projects.find(item => item.name === projectName)!
  const door = '/customer-requests'
  const customer = await result<{ id: string }>(await member.call('/customers', 'POST', {
    name: 'Synthetic customer', domains: ['cust-request.example'],
  }), 201)
  const directory = '/customers'
  const detail = directory + '/' + customer.id
  const customerRequests = door + '?kind=customer&id=' + customer.id
  const viewer = people.lead
  await result(await people.owner.call('/settings/operators/' + viewer.id + '/role', 'PATCH', { role: 'viewer', teamIds: [] }))

  const target = { kind: 'issue', id: privateIssue.id }
  const privateRequest = { target, customer: { id: customer.id }, words: 'Private customer words', contactEmail: 'private-contact@example.test' }
  const { id: hiddenId } = await result<{ id: string }>(await people.owner.call(door, 'POST', privateRequest), 201)
  const hidden = await member.call(customerRequests)
  expect(await result<RequestList>(hidden)).toEqual({ requests: [], hiddenCount: 1, history: [] })
  expect((await member.call(door + '?kind=issue&id=' + privateIssue.id)).status).toBe(404)
  expect(await result(await viewer.call(directory))).toEqual({ customers: [] })
  expect((await viewer.call(detail)).status).toBe(404)
  expect((await viewer.call(customerRequests)).status).toBe(404)

  const source = { kind: 'issue', id: first.id }
  const alternate = { kind: 'issue', id: second.id }
  const projectTarget = { kind: 'project', id: project.id }
  const tables = ['customers', 'customer_domains', 'customer_activity', 'customer_requests', 'customer_request_events', 'issue_activity', 'project_activity']
  const before = await snapshot(tables)
  expect((await member.call(door, 'POST', { ...privateRequest, customer: { name: 'Orphan', domains: ['orphan.example'] } })).status).toBe(404)
  expect((await member.call(door, 'POST', { ...privateRequest, target: source, customer: { name: 'Duplicate', domains: ['cust-request.example'] } })).status).toBe(409)
  expect((await member.call(door + '/' + hiddenId, 'PATCH', { target: source, expectedVersion: 1 })).status).toBe(404)
  expect((await guest.call(door, 'POST', { ...privateRequest, target: source })).status).toBe(403)
  expect(await snapshot(tables)).toEqual(before)

  const { id } = await result<{ id: string }>(await member.call(door, 'POST', {
    target: source, customer: { id: customer.id }, words: '  Exact **customer** words.\n',
  }), 201)
  const beforeMove = await snapshot(tables)
  expect((await member.call(door + '/' + id, 'PATCH', { target, expectedVersion: 1 })).status).toBe(404)
  expect(await snapshot(tables)).toEqual(beforeMove)
  const moves = await Promise.all([alternate, projectTarget].map(target =>
    member.call(door + '/' + id, 'PATCH', { target, expectedVersion: 1 })))
  expect(moves.map(move => move.status).sort()).toEqual([200, 409])

  const after = await result<RequestList>(await member.call(customerRequests))
  const destination = moves[0].ok ? alternate : projectTarget
  expect(after.hiddenCount).toBe(1)
  expect(after.requests).toMatchObject([{ id, version: 2, words: '  Exact **customer** words.\n', target: destination }])
  expect(after.history).toMatchObject([{ kind: 'moved', target: destination }, { kind: 'added', target: source }])
  expect(await result(await viewer.call(directory))).toMatchObject({ customers: [{ id: customer.id }] })
  expect((await result<Customer>(await viewer.call(detail))).id).toBe(customer.id)
  expect(await result<RequestList>(await viewer.call(customerRequests))).toEqual({ ...after, hiddenCount: 0 })
  const sourceHistory = await result<{ activity: { kind: string }[] }>(await member.call('/issues/' + first.identifier))
  expect(sourceHistory.activity.filter(entry => entry.kind.startsWith('customer_request.')).map(entry => entry.kind).sort())
    .toEqual(['customer_request.added', 'customer_request.moved_out'])
  const destHistory = await result<{ activity: { kind: string }[] }>(await member.call(
    destination.kind === 'issue' ? '/issues/' + second.identifier : '/projects/' + project.id))
  expect(destHistory.activity.filter(entry => entry.kind.startsWith('customer_request.')).map(entry => entry.kind))
    .toEqual(['customer_request.moved_in'])
  await result(await people.owner.call(door + '/' + id, 'PATCH', { target, expectedVersion: 2 }))
  expect(await result<RequestList>(await member.call(customerRequests)))
    .toEqual({ requests: [], hiddenCount: 2, history: [] })
  expect((await viewer.call(detail)).status).toBe(404)
  expect((await viewer.call(customerRequests)).status).toBe(404)
  await result(await people.owner.call(`/settings/teams/${privateTeam.id}/members/${viewer.id}`, 'PUT', { role: 'member' }))
  expect(await result<RequestList>(await viewer.call(customerRequests))).toMatchObject({
    requests: expect.arrayContaining([expect.objectContaining({ id: hiddenId }), expect.objectContaining({ id })]),
    hiddenCount: 0,
  })

  const guestHistory = await result<{ activity: { kind: string }[] }>(await guest.call('/issues/' + first.identifier))
  expect(guestHistory.activity.some(entry => entry.kind.startsWith('customer_request.'))).toBe(false)
})
