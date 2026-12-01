import './favorites.css'
import { Link } from '@tanstack/react-router'
import { useRef, useState, type ReactNode } from 'react'
import type { Favorite, FavoriteCommand, Favorites } from '../schema'
import { useFavorites } from './favorites-context'

type Folder = Favorites['folders'][number]
type RunCommand = (command: FavoriteCommand) => Promise<boolean>

export function FavoritesNavigation() {
  const { data, error, busy, ready, change, reload } = useFavorites()
  const [addingFolder, setAddingFolder] = useState(false)
  const [message, setMessage] = useState('')
  const disabled = !ready || busy
  async function run(command: FavoriteCommand) {
    setMessage('')
    try {
      await change(command)
      return true
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Favorites could not be updated.')
      return false
    }
  }

  return <nav className="favorites-navigation" aria-label="Favorites">
    <div className="favorites-heading">
      <h2>Favorites</h2>
      <button type="button" disabled={!ready} aria-expanded={addingFolder}
        onClick={() => setAddingFolder(!addingFolder)}>New folder</button>
    </div>
    {addingFolder && <FolderForm disabled={disabled} cancel={() => setAddingFolder(false)} save={async name => {
      if (await run({ action: 'create-folder', name })) setAddingFolder(false)
    }}/>}
    {data && <>
      <FavoriteList label="Favorites without a folder" items={data.items.filter(item => item.folderId === null)}
        folders={data.folders} disabled={disabled} run={run}/>
      {data.folders.map(folder => <FavoriteFolder key={folder.id} folder={folder} folders={data.folders}
        items={data.items.filter(item => item.folderId === folder.id)} disabled={disabled} run={run}/>)}
    </>}
    {error && <p role="alert">{error.message} <button type="button" onClick={reload}>Retry favorites</button></p>}
    {message && <p role="alert">{message}</p>}
  </nav>
}

function FolderForm({ name: initial = '', disabled, save, cancel }: {
  name?: string; disabled: boolean; save: (name: string) => Promise<void>; cancel: () => void
}) {
  const [name, setName] = useState(initial)
  return <form className="favorites-form" onSubmit={event => {
    event.preventDefault()
    void save(name)
  }}>
    <input aria-label="Folder name" autoFocus value={name} maxLength={120} required
      onChange={event => setName(event.target.value)}/>
    <div>
      <button type="submit" disabled={disabled || !name.trim()}>{initial ? 'Save name' : 'Create folder'}</button>
      <button type="button" onClick={cancel}>Cancel</button>
    </div>
  </form>
}

function FavoriteFolder({ folder, folders, items, disabled, run }: {
  folder: Folder; folders: Folder[]; items: Favorite[]; disabled: boolean; run: RunCommand
}) {
  const [renaming, setRenaming] = useState(false)
  return <details className="favorites-folder" open>
    <summary>{folder.name}</summary>
    <FavoriteList label={folder.name} items={items} folders={folders} disabled={disabled} run={run}/>
    {renaming ? <FolderForm name={folder.name} disabled={disabled} cancel={() => setRenaming(false)} save={async name => {
      if (await run({ action: 'rename-folder', folderId: folder.id, name })) setRenaming(false)
    }}/> : <div className="favorites-folder-actions">
      <button type="button" disabled={disabled} onClick={() => setRenaming(true)}>Rename folder</button>
      <button type="button" disabled={disabled} onClick={() => void run({ action: 'remove-folder', folderId: folder.id })}>Remove folder</button>
    </div>}
  </details>
}

function FavoriteList({ label, items, folders, disabled, run }: {
  label: string; items: Favorite[]; folders: Folder[]; disabled: boolean; run: RunCommand
}) {
  if (!items.length) return null
  return <ul className="favorites-list" aria-label={label}>
    {items.map((item, index) => <FavoriteRow key={item.id} item={item} folders={folders} disabled={disabled}
      canMoveUp={index > 0} canMoveDown={index < items.length - 1} run={run}/>)}
  </ul>
}

function FavoriteRow({ item, folders, disabled, canMoveUp, canMoveDown, run }: {
  item: Favorite; folders: Folder[]; disabled: boolean; canMoveUp: boolean; canMoveDown: boolean; run: RunCommand
}) {
  const summary = useRef<HTMLElement>(null)
  async function reorder(direction: 'up' | 'down') {
    if (await run({ action: 'reorder', id: item.id, direction })) summary.current?.focus()
  }
  return <li>
    <div className="favorite-row">
      <FavoriteLink item={item}>
        <span className="favorite-title">{item.title}</span>
        {'unreadCount' in item && item.unreadCount > 0 &&
          <>
            <span className="favorite-badge" aria-hidden="true">{item.unreadCount}</span>
            <span className="visually-hidden">{item.unreadCount} unread</span>
          </>}
      </FavoriteLink>
      <details className="favorite-actions" name="favorite-actions">
        <summary ref={summary} aria-label={'Favorite actions for ' + item.title}>⋯</summary>
        <div>
          <button type="button" disabled={disabled || !canMoveUp} onClick={() => void reorder('up')}>Move up</button>
          <button type="button" disabled={disabled || !canMoveDown} onClick={() => void reorder('down')}>Move down</button>
          {folders.length > 0 && <label>Move to folder
            <select value={item.folderId ?? ''} disabled={disabled} onChange={event => {
              void run({ action: 'move', id: item.id, folderId: event.target.value || null })
            }}>
              <option value="">No folder</option>
              {folders.map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
            </select>
          </label>}
          <button type="button" disabled={disabled} onClick={() => void run({
            action: 'unpin', kind: item.kind, subjectId: item.subjectId,
          })}>Remove from favorites</button>
        </div>
      </details>
    </div>
  </li>
}

function FavoriteLink({ item, children }: { item: Favorite; children: ReactNode }) {
  const props = { className: 'favorite-link', activeOptions: { exact: true }, title: item.title }
  if (item.kind === 'issue') return <Link {...props} to="/app/issues/$identifier" params={{ identifier: item.identifier }}>{children}</Link>
  if (item.kind === 'project') return <Link {...props} to="/app/projects/$projectId" params={{ projectId: item.subjectId }}>{children}</Link>
  return <Link {...props} to="/app/views/$viewId" params={{ viewId: item.subjectId }}>{children}</Link>
}
