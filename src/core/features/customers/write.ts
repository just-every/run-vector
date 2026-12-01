import { createUlid } from '../../shared/ids'
import { IntegrationError } from '../integrations/errors'
import { ownerExists, readCustomer } from './read'
import type { CustomerChange, CustomerEdit, NewCustomer } from './schema'

const invalidOwner = () => new IntegrationError(400, 'invalid_customer_owner', 'Choose an active workspace member as the customer owner.')
const staleCustomer = () => new IntegrationError(409, 'stale_customer', 'This customer changed. Reload before saving again.')

export async function commitCustomerBatch(db: D1Database, statements: D1PreparedStatement[]) {
  try {
    return await db.batch(statements)
  } catch (error) {
    if (/UNIQUE constraint failed: customer_domains\.workspace_id, customer_domains\.domain/i.test(String(error)))
      throw new IntegrationError(409, 'duplicate_customer_domain', 'A domain is already assigned to another customer.')
    throw error
  }
}

export async function createCustomer(db: D1Database, workspaceId: string, actor: string, input: NewCustomer) {
  const { id, statements } = prepareCustomerCreation(db, workspaceId, actor, input, new Date())
  const [created] = await commitCustomerBatch(db, statements)
  if (!created.meta.changes) throw invalidOwner()
  return readCustomer(db, workspaceId, id)
}

export function prepareCustomerCreation(
  db: D1Database, workspaceId: string, actor: string, input: NewCustomer, now: Date,
  admission: { sql: string; values: string[] } = { sql: '1', values: [] },
) {
  const id = createUlid(now), owner = input.ownerOperatorId ?? actor
  const statements = [
    db.prepare(`INSERT INTO customers
      (id, workspace_id, name, owner_operator_id, status, tier, employee_count, annual_revenue_usd, contacts_json, version)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 1 WHERE ${ownerExists} AND (${admission.sql})`)
      .bind(id, workspaceId, input.name, owner, input.status, input.tier, input.employeeCount, input.annualRevenueUsd,
        JSON.stringify(input.contacts), workspaceId, owner, ...admission.values),
    db.prepare(`INSERT INTO customer_domains (workspace_id, customer_id, domain)
      SELECT c.workspace_id, c.id, d.value FROM customers c, json_each(?) d WHERE c.workspace_id=? AND c.id=?`)
      .bind(JSON.stringify(input.domains), workspaceId, id),
    db.prepare(`INSERT INTO customer_activity (id, customer_id, actor_operator_id, version, occurred_at, changes_json)
      SELECT ?, id, ?, version, ?, '[]' FROM customers WHERE workspace_id=? AND id=?`)
      .bind(createUlid(now), actor, now.toISOString(), workspaceId, id),
  ]
  return { id, statements }
}

export async function editCustomer(db: D1Database, workspaceId: string, actor: string, id: string, edit: CustomerEdit) {
  const { expectedVersion, ...fields } = edit
  const current = await readCustomer(db, workspaceId, id)
  if (current.version !== expectedVersion) throw staleCustomer()
  const changes: CustomerChange[] = []
  for (const field of Object.keys(fields) as Array<keyof typeof fields>) {
    const after = fields[field]
    if (after !== undefined && JSON.stringify(current[field]) !== JSON.stringify(after))
      changes.push({ field, before: current[field], after })
  }
  if (!changes.length) return current
  const next = { ...current, ...fields }
  const now = new Date()
  const eventId = createUlid(now)
  // Recording a uniquely identified event admits the rest of the same D1 batch.
  // A stale edit or an ineligible owner leaves every following statement inert.
  const recorded = 'EXISTS (SELECT 1 FROM customer_activity WHERE id=?)'
  const statements = [
    db.prepare(`INSERT INTO customer_activity (id, customer_id, actor_operator_id, version, occurred_at, changes_json)
      SELECT ?, c.id, ?, c.version+1, ?, ? FROM customers c
      WHERE c.workspace_id=? AND c.id=? AND c.version=?
      AND (c.owner_operator_id IS ? OR ${ownerExists})`)
      .bind(eventId, actor, now.toISOString(), JSON.stringify(changes), workspaceId, id, expectedVersion,
        next.ownerOperatorId, workspaceId, next.ownerOperatorId),
    db.prepare(`UPDATE customers SET name=?, owner_operator_id=?, status=?, tier=?, employee_count=?,
      annual_revenue_usd=?, contacts_json=?, version=version+1 WHERE workspace_id=? AND id=? AND ${recorded}`)
      .bind(next.name, next.ownerOperatorId, next.status, next.tier, next.employeeCount, next.annualRevenueUsd,
        JSON.stringify(next.contacts), workspaceId, id, eventId),
  ]
  if (changes.some(change => change.field === 'domains')) {
    statements.push(
      db.prepare(`DELETE FROM customer_domains WHERE workspace_id=? AND customer_id=? AND ${recorded}`)
        .bind(workspaceId, id, eventId),
      db.prepare(`INSERT INTO customer_domains (workspace_id, customer_id, domain)
        SELECT ?, ?, value FROM json_each(?) WHERE ${recorded}`)
        .bind(workspaceId, id, JSON.stringify(next.domains), eventId),
    )
  }
  const [event] = await commitCustomerBatch(db, statements)
  const saved = await readCustomer(db, workspaceId, id)
  if (!event.meta.changes) {
    if (saved.version !== expectedVersion) throw staleCustomer()
    throw invalidOwner()
  }
  return saved
}
