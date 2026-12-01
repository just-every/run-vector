import { z } from 'zod'
import { viewIdSchema as id } from '../views/schema'

export const favoritesPath = '/api/favorites'
const kind = z.enum(['issue', 'project', 'view'])
const folderName = z.string().trim().min(1).max(120)
const subject = { kind, subjectId: id }

export const favoriteCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('pin'), ...subject }),
  z.strictObject({ action: z.literal('unpin'), ...subject }),
  z.strictObject({ action: z.literal('create-folder'), name: folderName }),
  z.strictObject({ action: z.literal('rename-folder'), folderId: id, name: folderName }),
  z.strictObject({ action: z.literal('remove-folder'), folderId: id }),
  z.strictObject({ action: z.literal('move'), id, folderId: id.nullable() }),
  z.strictObject({ action: z.literal('reorder'), id, direction: z.enum(['up', 'down']) }),
])

const entry = z.object({
  id,
  title: z.string(),
  folderId: id.nullable(),
  subjectId: id,
})
const unreadCount = z.number().int().nonnegative()
export const favoriteSchema = z.discriminatedUnion('kind', [
  entry.extend({ kind: z.literal('issue'), identifier: z.string(), unreadCount }),
  entry.extend({ kind: z.literal('project'), unreadCount }),
  entry.extend({ kind: z.literal('view') }),
])
export const favoritesSchema = z.object({
  folders: z.array(z.object({ id, name: folderName })),
  items: z.array(favoriteSchema),
})

export type FavoriteKind = z.infer<typeof kind>
export type FavoriteCommand = z.infer<typeof favoriteCommandSchema>
export type Favorites = z.infer<typeof favoritesSchema>
export type Favorite = z.infer<typeof favoriteSchema>
