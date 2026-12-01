import { createUlid } from '../../shared/ids'
import { inboxSubjects } from '../notifications/subjects'
import type { FavoriteCommand, Favorites } from './schema'

export class FavoriteError extends Error {
  constructor(readonly code: string, message: string, readonly status: 404 | 409) {
    super(message)
  }
}

const subjects = {
  issue: { table: 'issues', column: 'issue_id' },
  project: { table: 'projects', column: 'project_id' },
  view: { table: 'saved_views', column: 'view_id' },
} as const

// The request database supplies current team, workspace and saved-view visibility.
// Store only subject IDs. Titles and badges come from the same scoped snapshot.
const visibleFavorites = `
  SELECT f.id, f.folder_id AS folderId, f.position,
    COALESCE(i.id, p.id, v.id) AS subjectId,
    COALESCE(i.title, p.name, v.name) AS title,
    CASE WHEN i.id IS NOT NULL THEN 'issue' WHEN p.id IS NOT NULL THEN 'project' ELSE 'view' END AS kind,
    i.identifier, i.id AS issueId, p.id AS projectId
  FROM sidebar_favorites f
  LEFT JOIN issues i ON i.id=f.issue_id
  LEFT JOIN projects p ON p.id=f.project_id
  LEFT JOIN saved_views v ON v.id=f.view_id
  WHERE f.operator_id=? AND COALESCE(i.id, p.id, v.id) IS NOT NULL
`

export async function readFavorites(db: D1Database, actor: string): Promise<Favorites> {
  type ItemRow = {
    id: string; folderId: string | null; subjectId: string; title: string
    kind: 'issue' | 'project' | 'view'; identifier: string; unreadCount: number
  }
  const [folders, items] = await db.batch([
    db.prepare('SELECT id, name FROM favorite_folders WHERE operator_id=? ORDER BY id').bind(actor),
    db.prepare(`WITH visible_favorites AS (${visibleFavorites}),
      unread AS (
        SELECT issueId, projectId, count(*) AS count FROM (${inboxSubjects})
        WHERE readAt IS NULL AND snoozed=0 AND (issueId IS NOT NULL OR projectId IS NOT NULL)
        GROUP BY issueId, projectId
      )
      SELECT f.id, f.folderId, f.subjectId, f.title, f.kind, f.identifier,
        COALESCE(u.count, 0) AS unreadCount
      FROM visible_favorites f LEFT JOIN unread u ON u.issueId=f.issueId OR u.projectId=f.projectId
      ORDER BY f.position, f.id`).bind(actor, actor, actor, actor),
  ])
  return {
    folders: folders.results as Favorites['folders'],
    items: (items.results as ItemRow[]).map(({ kind, identifier, unreadCount, ...item }) => {
      if (kind === 'issue') return { ...item, kind, identifier, unreadCount }
      if (kind === 'project') return { ...item, kind, unreadCount }
      return { ...item, kind }
    }),
  }
}

const rootTail = `(SELECT COALESCE(MAX(position), 0) FROM sidebar_favorites
  WHERE operator_id=? AND folder_id IS NULL)`
const unavailable = () => new FavoriteError('not_found', 'That favorite, folder or item is unavailable.', 404)

export async function changeFavorites(db: D1Database, actor: string, command: FavoriteCommand) {
  switch (command.action) {
    case 'pin': {
      const { table, column } = subjects[command.kind]
      const result = await db.prepare(`INSERT INTO sidebar_favorites(id, operator_id, ${column}, position)
        SELECT ?, ?, id, ${rootTail}+1 FROM ${table} WHERE id=?
        ON CONFLICT(operator_id, ${column}) DO UPDATE SET ${column}=excluded.${column}`)
        .bind(createUlid(new Date()), actor, actor, command.subjectId).run()
      if (!result.meta.changes) throw unavailable()
      return
    }
    case 'unpin': {
      const { column } = subjects[command.kind]
      await db.prepare(`DELETE FROM sidebar_favorites WHERE operator_id=? AND ${column}=?`)
        .bind(actor, command.subjectId).run()
      return
    }
    case 'create-folder':
    case 'rename-folder': {
      try {
        const write = command.action === 'create-folder'
          ? db.prepare('INSERT INTO favorite_folders(id, operator_id, name) VALUES(?,?,?)')
            .bind(createUlid(new Date()), actor, command.name)
          : db.prepare('UPDATE favorite_folders SET name=? WHERE id=? AND operator_id=?')
            .bind(command.name, command.folderId, actor)
        if (!(await write.run()).meta.changes) throw unavailable()
      } catch (error) {
        if (/UNIQUE constraint failed: favorite_folders.operator_id, favorite_folders.name/.test(String(error)))
          throw new FavoriteError('name_conflict', 'A favorites folder already has that name.', 409)
        throw error
      }
      return
    }
    case 'remove-folder': {
      // Moving pins back to the root and deleting the empty folder commit together.
      await db.batch([
        db.prepare(`WITH tail AS MATERIALIZED (SELECT ${rootTail} AS position)
          UPDATE sidebar_favorites SET folder_id=NULL, position=position+(SELECT position FROM tail)
          WHERE operator_id=? AND folder_id=?`).bind(actor, actor, command.folderId),
        db.prepare('DELETE FROM favorite_folders WHERE operator_id=? AND id=?').bind(actor, command.folderId),
      ])
      return
    }
    case 'move': {
      const result = await db.prepare(`WITH visible_favorites AS (${visibleFavorites})
        UPDATE sidebar_favorites SET folder_id=?, position=CASE WHEN folder_id IS ? THEN position ELSE
          (SELECT COALESCE(MAX(position), 0)+1 FROM sidebar_favorites WHERE operator_id=? AND folder_id IS ?) END
        WHERE id IN (SELECT id FROM visible_favorites WHERE id=?)
          AND (? IS NULL OR EXISTS(SELECT 1 FROM favorite_folders WHERE operator_id=? AND id=?))`)
        .bind(actor, command.folderId, command.folderId, actor, command.folderId,
          command.id, command.folderId, actor, command.folderId).run()
      if (!result.meta.changes) throw unavailable()
      return
    }
    case 'reorder': {
      const before = command.direction === 'up'
      // Swap with the next visible sibling. Pin order is evaluated inside the
      // write transaction, including when another browser just moved a pin.
      await db.prepare(`WITH visible_favorites AS (${visibleFavorites}),
        moving AS MATERIALIZED (SELECT id, folderId, position FROM visible_favorites WHERE id=?),
        neighbor AS MATERIALIZED (SELECT f.id, f.position FROM visible_favorites f JOIN moving m
          ON f.folderId IS m.folderId AND f.position ${before ? '<' : '>'} m.position
          ORDER BY f.position ${before ? 'DESC' : 'ASC'} LIMIT 1)
        UPDATE sidebar_favorites SET position=CASE WHEN id=(SELECT id FROM moving)
          THEN (SELECT position FROM neighbor) ELSE (SELECT position FROM moving) END
        WHERE id IN (SELECT id FROM moving UNION ALL SELECT id FROM neighbor)
          AND EXISTS(SELECT 1 FROM neighbor)`).bind(actor, command.id).run()
    }
  }
}
