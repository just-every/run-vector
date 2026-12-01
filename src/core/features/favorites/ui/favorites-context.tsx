import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { fetchJson, useApiResource } from '../../../app/api-client'
import { useHydrated } from '../../../app/initial-resources'
import { favoritesPath, favoritesSchema, type FavoriteCommand, type Favorites } from '../schema'

type FavoriteScope = {
  data: Favorites | null
  error: Error | null
  ready: boolean
  busy: boolean
  reload: () => void
  change: (command: FavoriteCommand) => Promise<void>
}

const Context = createContext<FavoriteScope | null>(null)

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const resource = useApiResource(favoritesPath, favoritesSchema)
  const hydrated = useHydrated()
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [revokedData, setRevokedData] = useState<Favorites | null>(null)

  useEffect(() => {
    const revoke = () => setRevokedData(resource.data)
    window.addEventListener('vector:auth-lost', revoke)
    return () => window.removeEventListener('vector:auth-lost', revoke)
  }, [resource.data])

  const data = resource.data === revokedData ? null : resource.data

  async function change(command: FavoriteCommand) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      await fetchJson(favoritesPath, favoritesSchema, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(command),
      })
      // A delayed write response can carry titles that a later read has hidden.
      await resource.refreshAfterMutation()
    } catch (error) {
      resource.reload()
      throw error
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <Context.Provider value={{
    data, error: resource.error, ready: hydrated && data !== null,
    busy, reload: resource.reload, change,
  }}>{children}</Context.Provider>
}

export function useFavorites() {
  const scope = useContext(Context)
  if (!scope) throw new Error('Favorites provider is required')
  return scope
}
