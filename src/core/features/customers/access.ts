import type { Role } from '../roles/matrix'
import { canReadCustomers, canWriteCustomers } from './permissions'
import { IntegrationError } from '../integrations/errors'

async function customerActor(db: D1Database, actor: string) {
  return db.prepare('SELECT workspace_id AS workspaceId, role FROM operators WHERE id = ? AND removed_at IS NULL')
    .bind(actor).first<{ workspaceId: string; role: Role }>()
}

export async function customerWorkspace(db: D1Database, actor: string) {
  const access = await customerActor(db, actor)
  if (!access) throw new IntegrationError(401, 'unauthenticated', 'Sign in again to open Customers.')
  if (!canReadCustomers(access.role)) throw new IntegrationError(403, 'forbidden', 'Your workspace role cannot open Customers.')
  return access.workspaceId
}

export async function customerPageDenial(db: D1Database, path: string, actor: string) {
  if (!/^\/app\/customers(?:\/|$)/.test(path)) return null
  const access = await customerActor(db, actor)
  const create = path.replace(/\/$/, '') === '/app/customers/new'
  if (access && (create ? canWriteCustomers(access.role) : canReadCustomers(access.role))) return null
  return Response.json({ error: access ? 'forbidden' : 'unauthenticated' }, {
    status: access ? 403 : 401, headers: { 'Cache-Control': 'no-store' },
  })
}
