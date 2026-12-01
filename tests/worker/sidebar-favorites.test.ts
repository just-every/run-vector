import { expect, it } from 'vitest'
import { favoritesSchema } from '../../src/core/features/favorites/schema'
import { setupAdministration } from './administration-fixture'
import { invite, request } from './base-auth-fixture'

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
