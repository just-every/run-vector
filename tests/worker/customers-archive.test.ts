import { env } from 'cloudflare:workers'
import { expect, inject, it } from 'vitest'
import type { Customer } from '../../src/core/features/customers/schema'
import { setupAdministration } from './administration-fixture'
import { actor, invite, request } from './base-auth-fixture'
import { archiveRows, destination, finalBody, freshTarget, httpExport, stageArchive, targetCall, targetSignIn } from './http-archive-fixture'

it('[CUST-005 DATA-001 DATA-005] the native archive round trip preserves customer fields, references and activity', { timeout: 120_000 }, async () => {
  const { call, cookie, create } = await setupAdministration()
  const memberCookie = await invite('customer-owner@archive.test', cookie)
  const member = await actor(memberCookie)
  const created = await call('/customers', 'POST', {
    name: 'Synthetic Acme',
    domains: ['acme.example', 'acmecorp.example'],
    ownerOperatorId: member,
    status: 'Trial',
    tier: 'Enterprise',
    employeeCount: 250,
    annualRevenueUsd: 120000,
    contacts: [{ name: 'Synthetic Buyer', email: 'buyer@acme.example' }],
  })
  expect(created.status, await created.clone().text()).toBe(201)
  const { id, version } = await created.json() as Customer
  const path = '/customers/' + id
  const edited = await request('/api' + path, 'PATCH', { expectedVersion: version, annualRevenueUsd: 180000 }, memberCookie)
  expect(edited.status, await edited.clone().text()).toBe(200)
  const customer = await edited.json() as Customer

  const issue = await create()
  const destinationIssue = await create()
  const requestPath = '/customer-requests?kind=customer&id=' + id
  const added = await call('/customer-requests', 'POST', {
    target: { kind: 'issue', id: issue.id },
    customer: { id },
    words: 'Please preserve our **original words**.',
    contactName: 'Synthetic Buyer',
    contactEmail: 'buyer@acme.example',
    sourceUrl: 'https://acme.example/notes',
  })
  expect(added.status, await added.clone().text()).toBe(201)
  const requestId = (await added.json() as { id: string }).id
  const moved = await call('/customer-requests/' + requestId, 'PATCH', {
    target: { kind: 'issue', id: destinationIssue.id }, expectedVersion: 1,
  })
  expect(moved.status, await moved.clone().text()).toBe(200)
  const requests = await (await call(requestPath)).json()
  const records = await httpExport(call)
  const target = await freshTarget()
  const targetDb = destination.ARCHIVE_TARGET_DB
  const digests = inject('migrationDigests') as Record<string, string>
  await targetDb.exec('ALTER TABLE d1_migrations ADD COLUMN sha256 TEXT; ALTER TABLE d1_migrations ADD COLUMN state TEXT;')
  await targetDb.batch(Object.entries(digests).map(([name, digest]) =>
    targetDb.prepare("UPDATE d1_migrations SET sha256=?,state='applied' WHERE name=?").bind(digest, name),
  ))
  const job = await stageArchive(records, target)
  const restored = await targetCall('/api/portability/imports/' + job + '/finalize', 'POST', finalBody(records), target)
  expect(restored.status, await restored.clone().text()).toBe(200)

  const historical = await targetSignIn()
  const detail = await targetCall('/api' + path, 'GET', undefined, historical)
  expect(detail.status, await detail.clone().text()).toBe(200)
  expect(await detail.json()).toEqual(customer)
  const restoredRequests = await targetCall('/api' + requestPath, 'GET', undefined, historical)
  expect(restoredRequests.status, await restoredRequests.clone().text()).toBe(200)
  expect(await restoredRequests.json()).toEqual(requests)
  const reexport = await httpExport((path, method, body) => targetCall('/api' + path, method, body, historical))
  for (const table of ['customers', 'customer_domains', 'customer_activity', 'customer_requests', 'customer_request_events']) {
    const stored = (await env.DB.prepare('SELECT * FROM ' + table + ' ORDER BY 1,2').all()).results
    const exported = archiveRows(records, table)
    expect(exported).toHaveLength(['customer_domains', 'customer_activity', 'customer_request_events'].includes(table) ? 2 : 1)
    expect(exported).toEqual(expect.arrayContaining(stored))
    expect(archiveRows(reexport, table)).toEqual(exported)
  }
})
