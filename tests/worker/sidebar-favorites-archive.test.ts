import { env } from 'cloudflare:workers'
import { applyD1Migrations } from 'cloudflare:test'
import { readArchive } from '@runeditrun/rer/modules/portability'
import { expect, inject, it } from 'vitest'
import { createVectorArchive } from '../../src/core/features/data/archive-service.mjs'
import { favoritesSchema, type FavoriteCommand } from '../../src/core/features/favorites/schema'
import { setupAdministration } from './administration-fixture'
import { destination } from './http-archive-fixture'

it('[VIEW-010 DATA-001 DATA-005] portable restore keeps every favorite field, including folder membership and order', async () => {
  const owner = await setupAdministration()
  const issue = await owner.create({ title: 'Audit deliveries' })
  const projectResponse = await owner.call('/settings/projects', 'POST', {
    name: 'Delivery project', leadOperatorId: owner.owner,
  })
  expect(projectResponse.status).toBe(200)
  const { projects: [project] } = await projectResponse.json<{ projects: { id: string }[] }>()
  const viewResponse = await owner.call('/views', 'POST', { name: 'Previous deliveries', query: {} })
  expect(viewResponse.status).toBe(201)
  const view = await viewResponse.json<{ id: string }>()
  const change = async (command: FavoriteCommand) => {
    const response = await owner.call('/favorites', 'POST', command)
    expect(response.status, await response.clone().text()).toBe(200)
    return favoritesSchema.parse(await response.json())
  }
  const { folders: [folder] } = await change({ action: 'create-folder', name: 'Review' })
  await change({ action: 'pin', kind: 'issue', subjectId: issue.id })
  await change({ action: 'pin', kind: 'project', subjectId: project.id })
  const pinned = await change({ action: 'pin', kind: 'view', subjectId: view.id })
  await change({ action: 'move', id: pinned.items[0].id, folderId: folder.id })
  await change({ action: 'move', id: pinned.items[2].id, folderId: folder.id })
  await change({ action: 'reorder', id: pinned.items[2].id, direction: 'up' })

  const favoriteRows = async (db: D1Database) => (await db.batch([
    db.prepare('SELECT * FROM favorite_folders ORDER BY id'),
    db.prepare('SELECT * FROM sidebar_favorites ORDER BY folder_id, position'),
  ])).map(result => result.results)
  const expected = await favoriteRows(env.DB)
  expect(expected[0]).toMatchObject([{ id: folder.id, operator_id: owner.owner, name: folder.name }])
  expect(expected[1]).toMatchObject([
    { project_id: project.id, folder_id: null },
    { view_id: view.id, folder_id: folder.id },
    { issue_id: issue.id, folder_id: folder.id },
  ])

  await applyD1Migrations(destination.ARCHIVE_TARGET_DB, inject('migrations'))
  const source = await createVectorArchive({ db: env.DB, files: env.FILES })
  const target = await createVectorArchive({
    db: destination.ARCHIVE_TARGET_DB, files: destination.ARCHIVE_TARGET_FILES,
  })
  const exported = await source.exports.create()
  while ((await source.exports.advance(exported, { maxParts: 16 })).phase === 'building') {}
  let imported: string | undefined
  for await (const record of readArchive(await source.exports.download(exported))) {
    if (record.kind === 'manifest') imported = await target.imports.create(record)
    else if (record.kind === 'part') await target.imports.uploadPart(imported!, record.index, record)
    else await target.imports.finalize(imported!, { contentHash: record.contentHash, archiveHash: record.archiveHash })
  }
  await source.exports.abort(exported)
  expect(await favoriteRows(destination.ARCHIVE_TARGET_DB)).toEqual(expected)
}, 60_000)
