import { useEffect, useRef, useState, type SetStateAction } from 'react'
import { z } from 'zod'
import { ApiError, fetchJson, isUnavailableResourceError } from '../../app/api-client'
import { privateReads } from '../../app/read-lifecycle'
import { emptyDraft } from './schema'

type Snapshot<T> = { revision: string | null; clearedRevision: string | null; value: T | null }
type Cached<T> = { snapshot: Snapshot<T>; pending: boolean; recovery?: T }
type Editor<T> = { value: T | null; ready: boolean; message: string; recoverable: boolean }
const loading = { value: null, ready: false, message: '', recoverable: false } as const
const pollMs = 4_000

export function draftWrite(method: 'PUT' | 'DELETE', body: unknown) {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export function rememberClearedDraft(storageKey: string, revision: string) {
  localStorage.setItem(storageKey, JSON.stringify({ snapshot: clearedDraft(revision), pending: false }))
}

const clearedDraft = (revision: string) => ({ revision, clearedRevision: revision, value: null })

export function useAccountDraft<T>(
  path: string,
  storageKey: string | null,
  schema: z.ZodType<Snapshot<T>>,
  valueSchema: z.ZodType<T>,
  hasContent: (value: T) => boolean,
  paused: boolean,
  options?: { canChangeTeam?: boolean; restoreDefaults?: (value: T) => T },
) {
  const [editor, setEditor] = useState<{ key: string; state: Editor<T> } | null>(null)
  const controller = useRef<{
    update: (next: SetStateAction<T | null>) => void
    restore: () => void
    submitted: (revision: string) => void
    resume: () => void
  } | null>(null)
  const settings = useRef({ hasContent, paused, options })
  settings.current = { hasContent, paused, options }

  useEffect(() => {
    if (!storageKey) return
    const key = storageKey
    const cacheSchema = z.object({ snapshot: schema, pending: z.boolean(), recovery: valueSchema.optional() })
    let active = true, locked = false, ready = false, running = false, generation = 0
    let stored: string | null = null
    let cache: Cached<T> = { snapshot: emptyDraft, pending: false }
    let localError = '', syncMessage = ''
    let timer: number | undefined
    try {
      stored = localStorage.getItem(key)
      if (stored !== null) {
        const raw: unknown = JSON.parse(stored)
        const parsed = cacheSchema.safeParse(raw)
        if (parsed.success) cache = parsed.data
        else {
          // ISSUE-015 used this same key with just the form fields.
          const legacy = schema.safeParse({ revision: null, value: raw })
          if (legacy.success && legacy.data.value !== null && settings.current.hasContent(legacy.data.value))
            cache = { snapshot: legacy.data, pending: true }
        }
      }
    } catch {
      localError = 'This browser could not read the draft.'
    }
    const restoredValue = (value: T | null): T | null => value === null ? null
      : settings.current.options?.restoreDefaults?.(value) ?? value
    let value = restoredValue(cache.snapshot.value)
    const recoveryMessage = 'This draft changed in another browser. Your unsaved edits are available here.'
    if (cache.recovery !== undefined) syncMessage = recoveryMessage
    const publish = () => {
      if (active) setEditor({ key, state: {
        value, ready: ready && !locked, message: [localError, syncMessage].filter(Boolean).join(' '),
        recoverable: !locked && cache.recovery !== undefined,
      } })
    }
    const remember = () => {
      try {
        // A departing composer can flush its last edit. Its receipt must not
        // overwrite a cache another editor has since updated.
        if (!active && localStorage.getItem(key) !== stored) return
        const next = cache.snapshot.revision !== null || cache.pending || cache.snapshot.value !== null
          ? JSON.stringify(cache) : null
        if (next === stored) return
        if (next === null) localStorage.removeItem(key)
        else localStorage.setItem(key, next)
        stored = next
        localError = ''
      } catch {
        localError = 'This browser could not save the draft.'
      }
    }
    const schedule = (delay = 300) => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void sync(), delay)
    }
    const adopt = (remote: Snapshot<T>) => {
      // A clear invalidates all edits based on the previous draft. With two
      // active versions, show the account version and retain the unsaved edit.
      const recovery = remote.value === null || remote.clearedRevision !== cache.snapshot.clearedRevision ? undefined
        : cache.pending ? cache.snapshot.value ?? undefined : cache.recovery
      cache = { snapshot: remote, pending: false, recovery }
      value = restoredValue(remote.value)
      syncMessage = recovery !== undefined ? recoveryMessage
        : remote.value === null ? (ready ? 'This draft was cleared in another browser.' : '')
        : 'Loaded the latest draft from your account.'
    }
    const sync = async () => {
      if (locked || running || privateReads.paused || settings.current.paused) return
      window.clearTimeout(timer)
      running = true
      const started = cache, at = generation
      const signal = AbortSignal.timeout(pollMs)
      let again = false
      try {
        let remote: Snapshot<T>
        let conflict = false
        if (started.pending) {
          const method = started.snapshot.value === null ? 'DELETE' : 'PUT'
          try {
            const { revision, value } = started.snapshot
            const body = method === 'DELETE' ? { revision } : { revision, value }
            const init = draftWrite(method, body)
            const keepalive = new TextEncoder().encode(init.body).byteLength <= 60_000
            remote = await fetchJson(path, schema, { ...init, signal, keepalive })
          } catch (error) {
            if (!(error instanceof ApiError && error.status === 409)) throw error
            remote = schema.parse(error.body)
            // A previous write may have committed even if its reply was lost.
            conflict = remote.value === null || remote.clearedRevision !== started.snapshot.clearedRevision ||
              JSON.stringify(remote.value) !== JSON.stringify(started.snapshot.value)
          }
        } else remote = await fetchJson(path, schema, { signal })
        if (locked || generation !== at) return
        const remoteChanged = remote.revision !== started.snapshot.revision ||
          (remote.value === null) !== (started.snapshot.value === null)
        if (conflict || (!started.pending && remoteChanged)) {
          adopt(remote)
        } else if (cache === started) {
          cache = { ...cache, snapshot: remote, pending: false }
          syncMessage = cache.recovery === undefined ? '' : syncMessage
        } else {
          // An edit arrived while a receipt was in flight, on a still-current base.
          cache = { ...cache, snapshot: { ...remote, value: cache.snapshot.value } }
          again = true
        }
        remember()
      } catch (error) {
        if (generation !== at || locked) return
        if (settings.current.options?.canChangeTeam && started.pending && error instanceof ApiError && error.status === 404) {
          syncMessage = 'This draft could not be saved to your account. Choose an available team.'
        } else if (isUnavailableResourceError(error)) {
          value = null
          locked = true
          syncMessage = 'This draft is unavailable.'
        } else syncMessage = localError
          ? 'Account sync is unavailable.'
          : 'Account sync is unavailable. Local edits are recoverable in this browser.'
      } finally {
        if (generation === at) ready = true
        running = false
        publish()
        if (again && active) schedule()
        else if (again && cache.pending) void sync()
      }
    }
    const wake = () => {
      if (document.visibilityState === 'visible') void sync()
    }
    const flush = () => { if (cache.pending) void sync() }
    const authLost = () => {
      locked = true
      value = null
      publish()
    }
    const update = (next: SetStateAction<T | null>) => {
      if (locked || !ready) return
      value = typeof next === 'function' ? (next as (current: T | null) => T | null)(value) : next
      const content = value !== null && settings.current.hasContent(value) ? value : null
      if (content !== cache.snapshot.value || cache.recovery !== undefined) {
        const pending = cache.pending || content !== cache.snapshot.value
        cache = { snapshot: { ...cache.snapshot, value: content }, pending }
        syncMessage = ''
        remember()
        if (pending) schedule()
      }
      publish()
    }
    controller.current = {
      update,
      restore() { if (cache.recovery !== undefined) update(restoredValue(cache.recovery)) },
      submitted(revision) {
        ++generation
        window.clearTimeout(timer)
        value = null
        cache = { snapshot: clearedDraft(revision), pending: false }
        syncMessage = ''
        remember()
        publish()
      },
      resume: wake,
    }
    const stopResume = privateReads.onResume(wake)
    const poll = window.setInterval(wake, pollMs)
    window.addEventListener('focus', wake)
    window.addEventListener('online', wake)
    window.addEventListener('pagehide', flush)
    window.addEventListener('vector:auth-lost', authLost)
    document.addEventListener('visibilitychange', wake)
    void sync()
    return () => {
      controller.current = null
      active = false
      window.clearTimeout(timer)
      window.clearInterval(poll)
      stopResume()
      window.removeEventListener('focus', wake)
      window.removeEventListener('online', wake)
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('vector:auth-lost', authLost)
      document.removeEventListener('visibilitychange', wake)
      flush()
    }
  }, [path, schema, storageKey, valueSchema])

  useEffect(() => { if (!paused) controller.current?.resume() }, [paused])
  return {
    ...(editor?.key === storageKey ? editor.state : loading),
    update: (next: SetStateAction<T | null>) => controller.current?.update(next),
    restore: () => controller.current?.restore(),
    submitted: (revision: string) => controller.current?.submitted(revision),
  }
}
