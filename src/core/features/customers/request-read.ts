import { requestList, type RequestScope } from './request-schema'
import { requestUnavailable, targetAdmission, viewerReading, visibleCustomer, visibleRequestTarget } from './request-target'

const targetColumns = `r.issue_id AS issueId, r.project_id AS projectId,
  i.identifier, COALESCE(i.title, p.name) AS title`
const targetJoins = (alias: 'r' | 'event') =>
  `LEFT JOIN issues i ON i.id=${alias}.issue_id LEFT JOIN projects p ON p.id=${alias}.project_id`
const targetVisible = '(i.id IS NOT NULL OR p.id IS NOT NULL)'
const targetProjection = (row: Record<string, unknown>) => ({
  kind: row.issueId ? 'issue' : 'project',
  id: row.issueId ?? row.projectId,
  identifier: row.identifier,
  title: row.title,
})

export async function readRequests(db: D1Database, workspace: string, scope: RequestScope) {
  const admitted = scope.kind === 'customer'
    ? { sql: `EXISTS (SELECT 1 FROM customers c WHERE c.workspace_id=? AND c.id=? AND ${visibleCustomer})`, values: [workspace, scope.id] }
    : targetAdmission(workspace, { kind: scope.kind, id: scope.id })
  const filter = scope.kind === 'issue' ? 'r.issue_id=?' : scope.kind === 'project'
    ? '(r.project_id=? OR i.project_id=?)' : 'r.customer_id=?'
  const statements = [
    db.prepare(`SELECT (${admitted.sql}) AS allowed`).bind(...admitted.values),
    db.prepare(`SELECT r.id, r.customer_id AS customerId, c.name AS customerName,
      r.words, r.contact_name AS contactName, r.contact_email AS contactEmail, r.source_url AS sourceUrl,
      author.name AS actorName, r.created_at AS createdAt, r.version, ${targetColumns}
      FROM customer_requests r
      JOIN customers c ON c.workspace_id=r.workspace_id AND c.id=r.customer_id
      ${targetJoins('r')} LEFT JOIN operators author ON author.id=r.author_operator_id AND author.removed_at IS NULL
      WHERE r.workspace_id=? AND ${filter} AND ${targetVisible}
      ORDER BY r.created_at DESC, r.id DESC`)
      .bind(workspace, scope.id, ...(scope.kind === 'project' ? [scope.id] : [])),
  ]
  if (scope.kind === 'customer') statements.push(
    db.prepare(`SELECT count(*) AS total FROM customer_requests r WHERE r.workspace_id=? AND r.customer_id=?
      AND (NOT (${viewerReading}) OR ${visibleRequestTarget})`)
      .bind(workspace, scope.id),
    db.prepare(`SELECT event.id, event.kind, event.occurred_at AS occurredAt, actor.name AS actorName,
      event.issue_id AS issueId, event.project_id AS projectId, i.identifier, COALESCE(i.title, p.name) AS title
      FROM customer_request_events event JOIN customer_requests r ON r.id=event.request_id
      ${targetJoins('event')} LEFT JOIN operators actor ON actor.id=event.actor_operator_id AND actor.removed_at IS NULL
      WHERE r.workspace_id=? AND r.customer_id=? AND ${visibleRequestTarget} AND ${targetVisible}
      ORDER BY event.occurred_at DESC, event.id DESC`).bind(workspace, scope.id),
  )
  const [access, requests, total, history] = await db.batch<Record<string, unknown>>(statements)
  if (!access.results[0]?.allowed) throw requestUnavailable()
  return requestList.parse({
    requests: requests.results.map(row => ({ ...row, target: targetProjection(row) })),
    hiddenCount: total ? Number(total.results[0]?.total) - requests.results.length : 0,
    history: history?.results.map(row => ({ ...row, target: targetProjection(row) })) ?? [],
  })
}
