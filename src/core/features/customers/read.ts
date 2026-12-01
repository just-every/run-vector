import { IntegrationError } from '../integrations/errors'
import { visibleCustomer } from './request-target'
import { customerDetail, customerOptions, customersList } from './schema'

const columns = `c.id, c.name, c.owner_operator_id AS ownerOperatorId, owner.name AS ownerName, c.status, c.tier,
  c.employee_count AS employeeCount, c.annual_revenue_usd AS annualRevenueUsd, c.version,
  (SELECT json_group_array(domain ORDER BY domain) FROM customer_domains
    WHERE workspace_id=c.workspace_id AND customer_id=c.id) AS domains`
const ownerJoin = 'LEFT JOIN operators owner ON owner.id=c.owner_operator_id AND owner.workspace_id=c.workspace_id'

export async function listCustomers(db: D1Database, workspaceId: string) {
  const { results } = await db.prepare(`SELECT ${columns} FROM customers c ${ownerJoin}
    WHERE c.workspace_id=? AND ${visibleCustomer} ORDER BY c.name COLLATE NOCASE, c.id`).bind(workspaceId).all<{ domains: string }>()
  return customersList.parse({ customers: results.map(row => ({ ...row, domains: JSON.parse(row.domains) })) })
}

export async function readCustomer(db: D1Database, workspaceId: string, id: string) {
  const row = await db.prepare(`SELECT ${columns}, c.contacts_json AS contacts,
    (SELECT json_group_array(json_object(
      'version', a.version, 'actorOperatorId', a.actor_operator_id, 'actorName', actor.name,
      'occurredAt', a.occurred_at, 'changes', json(a.changes_json)
    ) ORDER BY a.version DESC) FROM customer_activity a
    LEFT JOIN operators actor ON actor.id=a.actor_operator_id AND actor.workspace_id=c.workspace_id
    WHERE a.customer_id=c.id) AS activity
    FROM customers c ${ownerJoin} WHERE c.workspace_id=? AND c.id=? AND ${visibleCustomer}`).bind(workspaceId, id)
    .first<{ domains: string; contacts: string; activity: string }>()
  if (!row) throw new IntegrationError(404, 'not_found', 'Customer is unavailable.')
  return customerDetail.parse({
    ...row, domains: JSON.parse(row.domains), contacts: JSON.parse(row.contacts), activity: JSON.parse(row.activity),
  })
}

const eligibleOwner = "workspace_id=? AND removed_at IS NULL AND suspended_at IS NULL AND role IN ('owner', 'admin', 'member')"
export const ownerExists = `EXISTS (SELECT 1 FROM operators WHERE ${eligibleOwner} AND id=?)`
export async function readCustomerOptions(db: D1Database, workspaceId: string) {
  const { results } = await db.prepare(`SELECT id, name FROM operators WHERE ${eligibleOwner}
    ORDER BY name COLLATE NOCASE, id`).bind(workspaceId).all()
  return customerOptions.parse({ owners: results })
}
