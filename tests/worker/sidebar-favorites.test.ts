import { env } from 'cloudflare:workers'
import { Hono } from 'hono'
import { expect, it } from 'vitest'
import { createApiApp } from '../../src/core/app/api'
import type { AppEnvironment } from '../../src/core/app/bindings'
import { favoritesSchema } from '../../src/core/features/favorites/schema'
import { createUlid } from '../../src/core/shared/ids'
import { setupAdministration } from './administration-fixture'
import { actor, bindings, invite, request, signIn } from './base-auth-fixture'

it('[VIEW-010] pins use current subject visibility and folder mutations belong to the signed-in member', async () => {
  const owner = await setupAdministration()
  const memberCookie = await invite('favorites-member@vector.test', owner.cookie, 'member')
  const member = (method = 'GET', data?: unknown) => request('/api/favorites', method, data, memberCookie)
  const read = async (response: Response) => {
    expect(response.status, await response.clone().text()).toBe(200)
    return favoritesSchema.parse(await response.json())
  }
  const created = await owner.call('/views', 'POST', { name: 'Private review', query: {} })
  expect(created.status).toBe(201)
  const view = await created.json<{ id: string }>()
  const issue = await owner.create({ title: 'Check shipment labels' })
  const pin = (kind: 'issue' | 'view', subjectId: string) => ({ action: 'pin', kind, subjectId })

  expect((await request('/api/favorites')).status).toBe(401)
  const denied = await member('POST', pin('view', view.id))
  expect(denied.status).toBe(404)
  expect(await denied.text()).not.toContain('Private review')
  expect((await member('POST', { ...pin('issue', issue.id), operatorId: owner.owner })).status).toBe(400)
  const pinned = await read(await member('POST', pin('issue', issue.id)))
  expect(pinned.items).toMatchObject([{ kind: 'issue', subjectId: issue.id, title: 'Check shipment labels' }])
  expect(await read(await member('POST', pin('issue', issue.id)))).toEqual(pinned)

  const personal = await read(await owner.call('/favorites', 'POST', { action: 'create-folder', name: 'Owner work' }))
  const remoteFolder = personal.folders[0].id
  expect(personal.items).toEqual([])
  expect((await member('POST', { action: 'move', id: pinned.items[0].id, folderId: remoteFolder })).status).toBe(404)
  expect((await member('POST', { action: 'rename-folder', folderId: remoteFolder, name: 'Outsider change' })).status).toBe(404)
  expect(await read(await member('POST', { action: 'remove-folder', folderId: remoteFolder }))).toEqual(pinned)
  expect(await read(await owner.call('/favorites'))).toEqual(personal)

  const { folders: [folder] } = await read(await member('POST', { action: 'create-folder', name: 'Deliveries' }))
  const moved = await read(await member('POST', { action: 'move', id: pinned.items[0].id, folderId: folder.id }))
  expect(moved.items[0].folderId).toBe(folder.id)
  expect(await read(await member('POST', { action: 'remove-folder', folderId: folder.id }))).toEqual(pinned)
  expect((await owner.call('/issues/' + issue.identifier, 'DELETE', { expectedVersion: issue.version, confirmed: true })).status).toBe(200)
  const afterDelete = await read(await member())
  expect(afterDelete.items).toEqual([])
})

it('[VIEW-010 ROLE-011 DATA-011] suspension retains favorites and deliberate erasure removes them', async () => {
  const owner = await setupAdministration()
  const email = 'favorites-lifecycle@vector.test'
  const cookie = await invite(email, owner.cookie, 'member')
  const member = await actor(cookie)
  const issue = await owner.create()
  const change = async (command: unknown) => {
    const response = await request('/api/favorites', 'POST', command, cookie)
    expect(response.status, await response.clone().text()).toBe(200)
    return favoritesSchema.parse(await response.json())
  }
  const { folders: [folder] } = await change({ action: 'create-folder', name: 'My review' })
  const pinned = await change({ action: 'pin', kind: 'issue', subjectId: issue.id })
  const expected = await change({ action: 'move', id: pinned.items[0].id, folderId: folder.id })
  const suspend = () => owner.call('/settings/operators/' + member + '/suspend', 'POST', { assignments: 'unassign' })
  expect((await suspend()).status).toBe(200)
  expect((await request('/api/favorites', 'GET', undefined, cookie)).status).toBe(401)
  expect((await owner.call('/settings/operators/' + member + '/reactivate', 'POST', {})).status).toBe(200)
  const active = await request('/api/favorites', 'GET', undefined, await signIn(email))
  expect(active.status).toBe(200)
  expect(favoritesSchema.parse(await active.json())).toEqual(expected)

  expect((await suspend()).status).toBe(200)
  const subject = { email }
  const preview = await owner.call('/data/erasure/preview', 'POST', subject)
  expect(preview.status, await preview.clone().text()).toBe(200)
  const { confirmation } = await preview.json<{ confirmation: string }>()
  const erased = await owner.call('/data/erasure', 'POST', { subject, confirmation })
  expect(erased.status, await erased.clone().text()).toBe(200)
  expect(await env.DB.prepare('SELECT 1 FROM sidebar_favorites WHERE operator_id=?').bind(member).first()).toBeNull()
  expect(await env.DB.prepare('SELECT 1 FROM favorite_folders WHERE operator_id=?').bind(member).first()).toBeNull()
})

it('[VIEW-010 ROLE-002] a shared view, project and issue from another workspace cannot be pinned or read', async () => {
  const owner = await setupAdministration()
  const { teams } = await owner.mutate('/settings/teams', 'POST', { name: 'Shipping', identifierPrefix: 'SHIP' })
  const team = teams.find(row => row.name === 'Shipping')!
  const projectResponse = await owner.call('/settings/projects', 'POST', {
    name: 'Shipment tracking', leadOperatorId: owner.owner,
  })
  expect(projectResponse.status).toBe(200)
  const { projects: [project] } = await projectResponse.json<{ projects: { id: string }[] }>()
  const issue = await owner.create({ title: 'Confirm the shipment', projectId: project.id, teamId: team.id })
  const viewResponse = await owner.call('/views', 'POST', { name: 'Shipping view', isShared: true, query: {} })
  expect(viewResponse.status).toBe(201)
  const view = await viewResponse.json<{ id: string }>()
  const commands = [
    { action: 'pin', kind: 'issue', subjectId: issue.id },
    { action: 'pin', kind: 'project', subjectId: project.id },
    { action: 'pin', kind: 'view', subjectId: view.id },
  ]
  for (const command of commands) expect((await owner.call('/favorites', 'POST', command)).status).toBe(200)
  const before = await owner.call('/favorites')
  expect(favoritesSchema.parse(await before.json()).items).toHaveLength(3)

  // Keep the pins in place while the seeded subject graph belongs to another workspace.
  const now = new Date()
  const foreign = createUlid(now)
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES(?,'Foreign','UTC',?,?)")
      .bind(foreign, now.toISOString(), now.toISOString()),
    env.DB.prepare('UPDATE teams SET workspace_id=? WHERE id=?').bind(foreign, team.id),
    env.DB.prepare('UPDATE projects SET workspace_id=? WHERE id=?').bind(foreign, project.id),
    env.DB.prepare('UPDATE saved_views SET workspace_id=? WHERE id=?').bind(foreign, view.id),
  ])
  // The installation bootstrap rejects multiple workspaces. Exercise the
  // native API with its session and visibility checks against this fixture.
  const api = new Hono<AppEnvironment>().route('/api', createApiApp())
  const call = (command?: unknown) => api.request(bindings.APP_ORIGIN + '/api/favorites', {
    method: command ? 'POST' : 'GET',
    headers: {
      cookie: owner.cookie, host: new URL(bindings.APP_ORIGIN).host,
      Origin: bindings.APP_ORIGIN, 'content-type': 'application/json',
    },
    body: command ? JSON.stringify(command) : undefined,
  }, bindings)
  for (const command of commands) {
    const response = await call(command)
    expect(response.status, await response.text()).toBe(404)
  }
  const after = await call()
  expect(after.status).toBe(200)
  expect(favoritesSchema.parse(await after.json()).items).toEqual([])
})
