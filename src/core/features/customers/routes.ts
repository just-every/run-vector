import type { Context, Hono } from 'hono'
import type { z } from 'zod'
import type { AppEnvironment } from '../../app/bindings'
import { readRequestJson } from '../../app/input'
import { IntegrationError } from '../integrations/errors'
import { requireCustomerAccess } from './access'
import { listCustomers, readCustomer, readCustomerOptions } from './read'
import { customerEdit, customerId, newCustomer } from './schema'
import { createCustomer, editCustomer } from './write'
import { readRequests } from './request-read'
import { moveRequest, newRequest, requestScope } from './request-schema'
import { addRequest, moveCustomerRequest } from './request-write'

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  const issue = result.error.issues[0]
  const field = issue.path.join('.')
  throw new IntegrationError(400, 'invalid_customer_input', field ? `${field}: ${issue.message}` : issue.message)
}

async function withCustomerWorkspace<T>(c: Context<AppEnvironment>, read: (workspace: string) => Promise<T>) {
  const db = c.env.DB, actor = c.get('operatorId')
  const access = await requireCustomerAccess(db, actor)
  const result = await read(access.workspaceId)
  const current = await requireCustomerAccess(db, actor)
  if (current.workspaceId !== access.workspaceId || current.role !== access.role)
    throw new IntegrationError(404, 'not_found', 'Customer is unavailable.')
  // Customer write receipts include the full private record, just like reads.
  if (c.req.method === 'POST' || c.req.method === 'PATCH') c.set('mutationPageProjection', true)
  return result
}

export function addCustomerRoutes(app: Hono<AppEnvironment>) {
  app.get('/customer-requests', async c => {
    const scope = parse(requestScope, c.req.query())
    return c.json(await withCustomerWorkspace(c, workspace => readRequests(c.env.DB, workspace, scope)))
  })
  app.post('/customer-requests', async c => {
    const input = parse(newRequest, await readRequestJson(c.req.raw))
    return c.json(await withCustomerWorkspace(c, workspace => addRequest(c.env.DB, workspace, c.get('operatorId'), input)), 201)
  })
  app.patch('/customer-requests/:id', async c => {
    const id = parse(customerId, c.req.param('id'))
    const input = parse(moveRequest, await readRequestJson(c.req.raw))
    return c.json(await withCustomerWorkspace(c, workspace => moveCustomerRequest(c.env.DB, workspace, c.get('operatorId'), id, input)))
  })
  app.get('/customers', async c => c.json(await withCustomerWorkspace(c, workspace => listCustomers(c.env.DB, workspace))))
  app.get('/customers/options', async c => c.json(await withCustomerWorkspace(c, workspace => readCustomerOptions(c.env.DB, workspace))))
  app.get('/customers/:id', async c => {
    const id = parse(customerId, c.req.param('id'))
    return c.json(await withCustomerWorkspace(c, workspace => readCustomer(c.env.DB, workspace, id)))
  })
  app.post('/customers', async c => {
    const input = parse(newCustomer, await readRequestJson(c.req.raw))
    return c.json(await withCustomerWorkspace(c, workspace => createCustomer(c.env.DB, workspace, c.get('operatorId'), input)), 201)
  })
  app.patch('/customers/:id', async c => {
    const id = parse(customerId, c.req.param('id'))
    const input = parse(customerEdit, await readRequestJson(c.req.raw))
    return c.json(await withCustomerWorkspace(c, workspace => editCustomer(c.env.DB, workspace, c.get('operatorId'), id, input)))
  })
}
