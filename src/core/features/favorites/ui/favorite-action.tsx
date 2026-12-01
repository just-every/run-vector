import { useState } from 'react'
import type { FavoriteKind } from '../schema'
import { useFavorites } from './favorites-context'

export function FavoriteAction({ kind, subjectId }: { kind: FavoriteKind; subjectId: string }) {
  const { data, busy, ready, change } = useFavorites()
  const [error, setError] = useState('')
  const pinned = data?.items.some(item => item.kind === kind && item.subjectId === subjectId) ?? false

  return <div className="favorite-action">
    <button type="button" disabled={busy || !ready} onClick={async () => {
      setError('')
      try { await change({ action: pinned ? 'unpin' : 'pin', kind, subjectId }) }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Favorites could not be updated.') }
    }}>{pinned ? 'Remove from favorites' : 'Add to favorites'}</button>
    {error && <p role="alert">{error}</p>}
  </div>
}
