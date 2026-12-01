import { env } from 'cloudflare:workers'
import { Hono } from 'hono'
import { expect, it } from 'vitest'
import { createApiApp } from '../../src/core/app/api'
import type { AppEnvironment } from '../../src/core/app/bindings'
import type { Customer } from '../../src/core/features/customers/schema'
import { setupAdministration } from './administration-fixture'
import { bindings, invite, request } from './base-auth-fixture'
import { afterQuery } from './discussion-projection-fixture'
import { roleWorkspace } from './role-fixture'

async function json<T>(response: Response, status = 200) {
  expect(response.status, await response.clone().text()).toBe(status)
  return response.json() as Promise<T>
}

it('[CUST-005] native customer doors record changes, reserve domains atomically and enforce workspace roles', async () => {
  const { owner, member, guest, people } = await roleWorkspace()
  const input = {
    name: 'Synthetic Acme',
    domains: [' ACMECORP.EXAMPLE. ', 'acme.example'],
    ownerOperatorId: member.id,
    tier: 'Enterprise',
    employeeCount: 250,
    annualRevenueUsd: 120000,
    contacts: [{ name: 'Synthetic Buyer', email: 'buyer@acme.example' }],
  }
  const created = await json<Customer>(await member.call('/customers', 'POST', input), 201)
  const detail = '/customers/' + created.id
  expect(created).toMatchObject({ ...input, domains: ['acme.example', 'acmecorp.example'], status: 'Active', version: 1 })
  expect(created.activity).toMatchObject([{ version: 1, actorOperatorId: member.id, changes: [] }])

  const updated = await json<Customer>(await people.owner.call(detail, 'PATCH', {
    expectedVersion: 1, annualRevenueUsd: 180000,
  }))
  expect(updated).toMatchObject({ version: 2, annualRevenueUsd: 180000 })
  expect(updated.activity[0]).toMatchObject({
    version: 2, actorOperatorId: owner,
    changes: [{ field: 'annualRevenueUsd', before: 120000, after: 180000 }],
  })
  expect(await json(await member.call(detail))).toEqual(updated)
  expect(await json(await people.owner.call('/customers'))).toMatchObject({
    customers: [{ id: created.id, domains: created.domains, annualRevenueUsd: 180000 }],
  })
  expect(await json(await member.call(detail, 'PATCH', { expectedVersion: 2, annualRevenueUsd: 180000 }))).toEqual(updated)

  const second = await json<Customer>(await people.owner.call('/customers', 'POST', {
    name: 'Synthetic Beta', domains: ['beta.example'],
  }), 201)
  const secondDoor = '/customers/' + second.id
  const collisions = [
    await member.call('/customers', 'POST', { ...input, name: 'Duplicate', domains: ['unused.example', 'ACME.EXAMPLE.'] }),
    await member.call(secondDoor, 'PATCH', { expectedVersion: 1, annualRevenueUsd: 500, domains: ['acme.example'] }),
  ]
  for (const response of collisions)
    expect(await json(response, 409)).toMatchObject({ error: 'duplicate_customer_domain' })
  expect(await json(await member.call(secondDoor))).toEqual(second)

  const contenders = await Promise.all([190000, 200000].map(annualRevenueUsd =>
    member.call(detail, 'PATCH', { expectedVersion: 2, annualRevenueUsd })))
  expect(contenders.map(response => response.status).sort()).toEqual([200, 409])
  const winner = await json<Customer>(contenders.find(response => response.ok)!)
  expect(winner.activity).toHaveLength(3)
  expect(winner.activity[0].changes).toEqual([{ field: 'annualRevenueUsd', before: 180000, after: winner.annualRevenueUsd }])
  expect(await json(await member.call(detail))).toEqual(winner)

  expect((await request('/api/customers')).status).toBe(401)
  for (const path of ['/customers', '/customers/options', detail])
    expect((await guest.call(path)).status).toBe(403)
  expect((await guest.call('/customers', 'POST', { name: 'Guest', domains: ['guest.example'] })).status).toBe(403)
  expect((await guest.call(detail, 'PATCH', { expectedVersion: 3, annualRevenueUsd: 1 })).status).toBe(403)
  expect((await member.call(detail, 'PATCH', { expectedVersion: 3, ownerOperatorId: guest.id })).status).toBe(400)
  expect((await member.call(detail, 'PATCH', { expectedVersion: 3, annualRevenueUsd: 1.5 })).status).toBe(400)
  const reassigned = await json<Customer>(await member.call(detail, 'PATCH', {
    expectedVersion: 3, ownerOperatorId: owner, domains: ['new-acme.example'], tier: 'Growth', contacts: [],
  }))
  expect(reassigned).toMatchObject({ ownerOperatorId: owner, domains: ['new-acme.example'], tier: 'Growth', contacts: [], version: 4 })
  expect(reassigned.activity[0].changes.map(change => change.field).sort()).toEqual(['contacts', 'domains', 'ownerOperatorId', 'tier'])
  const reusedDomain = await json<Customer>(await member.call(secondDoor, 'PATCH', {
    expectedVersion: 1, domains: ['acme.example', 'beta.example'],
  }))
  expect(reusedDomain.domains).toEqual(['acme.example', 'beta.example'])
  await json(await people.owner.call('/settings/operators/' + member.id + '/role', 'PATCH', { role: 'viewer', teamIds: [] }))
  expect((await member.call(detail)).status).toBe(404)
  expect((await member.call(detail, 'PATCH', { expectedVersion: 4, annualRevenueUsd: 1 })).status).toBe(403)
})

it('[CUST-005 BASE-ACCESS-002] a customer write receipt requires the session that committed the edit', async () => {
  const { call, cookie } = await setupAdministration()
  const member = await invite('customer-editor@roles.test', cookie)
  const created = await json<Customer>(await call('/customers', 'POST', {
    name: 'Confidential customer',
    domains: ['receipt.example'],
    annualRevenueUsd: 120000,
  }), 201)
  const path = '/customers/' + created.id
  let workspaceReads = 0
  const db = afterQuery(async query => {
    if (query.includes('SELECT workspace_id AS workspaceId, role FROM operators') && ++workspaceReads === 2) {
      expect((await request('/auth/signout', 'POST', {}, member)).status).toBe(204)
    }
  })
  const response = await request('/api' + path, 'PATCH', {
    expectedVersion: created.version,
    annualRevenueUsd: 180000,
  }, member, { DB: db })
  expect(workspaceReads).toBe(2)
  expect(await json(response, 401)).toEqual({ error: 'unauthenticated' })
  const saved = await json<Customer>(await call(path))
  expect(saved).toMatchObject({ version: 2, annualRevenueUsd: 180000 })
  expect(saved.activity).toHaveLength(2)
})

it('[CUST-005] the same company domain can exist in an independent workspace without exposing its customer or owner', async () => {
  const { cookie, create, team } = await roleWorkspace()
  const issue = await create({ teamId: team.id })
  // This seed has a single-workspace bootstrap. Seed the second workspace only as a scope fixture.
  const workspace = 'customer-isolation-fixture'
  const customer = '01J00000000000000000000090'
  const operator = '01J00000000000000000000091'
  const now = new Date().toISOString()
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace_settings (id,name,timezone,created_at,updated_at) VALUES (?,'Synthetic Outside','UTC',?,?)").bind(workspace, now, now),
    env.DB.prepare("INSERT INTO operators (id,workspace_id,name,email,role,created_at,updated_at) VALUES (?,?,'Outside','outside@scope.example','member',?,?)").bind(operator, workspace, now, now),
    env.DB.prepare("INSERT INTO customers VALUES (?,?,'Outside',?,'Active','Starter',NULL,10,'[]',1)").bind(customer, workspace, operator),
    env.DB.prepare("INSERT INTO customer_domains VALUES (?,?,'scope.example')").bind(workspace, customer),
  ])
  // Enter at the native API mount so the installed app's single-workspace
  // bootstrap does not reject the isolation fixture before the feature runs.
  const api = new Hono<AppEnvironment>().route('/api', createApiApp())
  const call = (path: string, method = 'GET', data?: unknown) => api.request(bindings.APP_ORIGIN + '/api' + path, {
    method,
    headers: { Cookie: cookie, Origin: bindings.APP_ORIGIN, Host: new URL(bindings.APP_ORIGIN).host, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  }, bindings)
  const isolated = { name: 'Synthetic Inside', domains: ['scope.example'] }
  expect(await json(await call('/customers', 'POST', { ...isolated, ownerOperatorId: operator }), 400))
    .toMatchObject({ error: 'invalid_customer_owner' })
  const created = await json<Customer>(await call('/customers', 'POST', isolated), 201)
  const list = await json<{ customers: Array<{ id: string }> }>(await call('/customers'))
  expect(list.customers.map(row => row.id)).toContain(created.id)
  expect(list.customers.map(row => row.id)).not.toContain(customer)
  expect((await call('/customers/' + customer)).status).toBe(404)
  expect((await call('/customers/' + customer, 'PATCH', { expectedVersion: 1, name: 'Attempt' })).status).toBe(404)
  const requestPath = '/customer-requests'
  expect((await call(requestPath + '?kind=customer&id=' + customer)).status).toBe(404)
  expect((await call(requestPath, 'POST', {
    target: { kind: 'issue', id: issue.id }, customer: { id: customer }, words: 'Independent workspace request',
  })).status).toBe(404)
  expect(await json(await call(requestPath + '?kind=issue&id=' + issue.id))).toEqual({ requests: [], hiddenCount: 0, history: [] })
})
