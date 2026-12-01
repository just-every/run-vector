import { createUlid } from '../../shared/ids'
import { IntegrationError } from '../integrations/errors'
import type { MoveRequest, NewRequest, WorkTarget } from './request-schema'
import { issueAndProject, requestUnavailable, targetAdmission, visibleRequestTarget } from './request-target'
import { commitCustomerBatch, prepareCustomerCreation } from './write'

const eventRecorded = 'EXISTS (SELECT 1 FROM customer_request_events WHERE id=?)'

function workActivity(
  db: D1Database, target: WorkTarget, event: string, actor: string, at: Date,
  kind: 'added' | 'moved_in' | 'moved_out',
) {
  const table = target.kind === 'issue' ? 'issue_activity' : 'project_activity'
  const time = at.toISOString()
  // The native work history records the action without exposing customer
  // content or an identifier for a potentially private move destination.
  return db.prepare(`INSERT INTO ${table} (id, ${target.kind}_id, actor_operator_id, kind, created_at, updated_at)
    SELECT ?, ?, ?, ?, ?, ? WHERE ${eventRecorded}`)
    .bind(createUlid(at), target.id, actor, 'customer_request.' + kind, time, time, event)
}

export async function addRequest(db: D1Database, workspace: string, actor: string, input: NewRequest) {
  const now = new Date()
  const at = now.toISOString()
  const id = createUlid(now), event = createUlid(now)
  const target = targetAdmission(workspace, input.target)
  const customer = 'id' in input.customer ? { id: input.customer.id, statements: [] }
    : prepareCustomerCreation(db, workspace, actor, input.customer, now, target)
  const [created] = (await commitCustomerBatch(db, [
    ...customer.statements,
    db.prepare(`INSERT INTO customer_requests (id, workspace_id, customer_id, issue_id, project_id, words,
      contact_name, contact_email, source_url, author_operator_id, created_at, version)
      SELECT ?, c.workspace_id, c.id, ?, ?, ?, ?, ?, ?, ?, ?, 1 FROM customers c
      WHERE c.workspace_id=? AND c.id=? AND (${target.sql})`)
      .bind(id, ...issueAndProject(input.target), input.words, input.contactName ?? null, input.contactEmail ?? null,
        input.sourceUrl ?? null, actor, at, workspace, customer.id, ...target.values),
    db.prepare(`INSERT INTO customer_request_events (id, request_id, issue_id, project_id, actor_operator_id, kind, occurred_at)
      SELECT ?, id, issue_id, project_id, ?, 'added', ? FROM customer_requests WHERE workspace_id=? AND id=?`)
      .bind(event, actor, at, workspace, id),
    workActivity(db, input.target, event, actor, now, 'added'),
  ])).slice(customer.statements.length)
  if (!created.meta.changes) throw requestUnavailable()
  return { id, version: 1 }
}

const stale = () => new IntegrationError(409, 'stale_customer_request', 'This request changed. Reload before moving it again.')

export async function moveCustomerRequest(db: D1Database, workspace: string, actor: string, id: string, input: MoveRequest) {
  const current = await db.prepare(`SELECT r.issue_id AS issueId, r.project_id AS projectId, r.version
    FROM customer_requests r WHERE r.workspace_id=? AND r.id=? AND ${visibleRequestTarget}`)
    .bind(workspace, id).first<{ issueId: string | null; projectId: string | null; version: number }>()
  if (!current) throw requestUnavailable()
  if (current.version !== input.expectedVersion) throw stale()
  const source: WorkTarget = current.issueId
    ? { kind: 'issue', id: current.issueId } : { kind: 'project', id: current.projectId! }
  if (source.kind === input.target.kind && source.id === input.target.id)
    throw new IntegrationError(400, 'invalid_customer_request_target', 'Choose a different issue or project.')

  const target = targetAdmission(workspace, input.target)
  const now = new Date(), event = createUlid(now)
  const destination = issueAndProject(input.target)
  // The event admits the rest of this batch only when both targets are still
  // visible and the request still has the reviewed version.
  const [recorded] = await db.batch([
    db.prepare(`INSERT INTO customer_request_events (id, request_id, issue_id, project_id, actor_operator_id, kind, occurred_at)
      SELECT ?, r.id, ?, ?, ?, 'moved', ? FROM customer_requests r
      WHERE r.workspace_id=? AND r.id=? AND r.version=? AND ${visibleRequestTarget} AND (${target.sql})`)
      .bind(event, ...destination, actor, now.toISOString(), workspace, id, input.expectedVersion, ...target.values),
    db.prepare(`UPDATE customer_requests SET issue_id=?, project_id=?, version=version+1
      WHERE workspace_id=? AND id=? AND ${eventRecorded}`).bind(...destination, workspace, id, event),
    workActivity(db, source, event, actor, now, 'moved_out'),
    workActivity(db, input.target, event, actor, now, 'moved_in'),
  ])
  if (!recorded.meta.changes) {
    const version = await db.prepare(`SELECT r.version FROM customer_requests r
      WHERE r.workspace_id=? AND r.id=? AND ${visibleRequestTarget} AND (${target.sql})`)
      .bind(workspace, id, ...target.values).first<number>('version')
    if (version !== null) throw stale()
    throw requestUnavailable()
  }
  return { id, version: input.expectedVersion + 1 }
}
