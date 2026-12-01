import { env } from 'cloudflare:workers'
import { expect, inject, it } from 'vitest'
import type { Customer } from '../../src/core/features/customers/schema'
import { setupAdministration } from './administration-fixture'
import { actor, invite, request } from './base-auth-fixture'
import { archiveRows, destination, finalBody, freshTarget, httpExport, stageArchive, targetCall, targetSignIn } from './http-archive-fixture'

it('[CUST-005 DATA-001 DATA-005] the native archive round trip preserves customer fields, references and activity', { timeout: 120_000 }, async () => {
  const { call, cookie } = await setupAdministration()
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
  const reexport = await httpExport((path, method, body) => targetCall('/api' + path, method, body, historical))
  for (const table of ['customers', 'customer_domains', 'customer_activity']) {
    const stored = (await env.DB.prepare('SELECT * FROM ' + table + ' ORDER BY 1,2').all()).results
    const exported = archiveRows(records, table)
    expect(exported).toHaveLength(table === 'customers' ? 1 : 2)
    expect(exported).toEqual(expect.arrayContaining(stored))
    expect(archiveRows(reexport, table)).toEqual(exported)
  }
})
