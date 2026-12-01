import { useEffect, useRef, useState, type SetStateAction } from 'react'
import { z } from 'zod'
import { ApiError, fetchJson, isUnavailableResourceError } from '../../app/api-client'
import { privateReads } from '../../app/read-lifecycle'
import { emptyDraft } from './schema'

type Snapshot<T> = { revision: string | null; value: T | null }
type Cached<T> = { snapshot: Snapshot<T>; pending: boolean }
type Editor<T> = { value: T | null; ready: boolean; message: string }
const loading = { value: null, ready: false, message: '' } as const
const pollMs = 4_000

export function draftWrite(method: 'PUT' | 'DELETE', body: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export function rememberClearedDraft(storageKey: string, revision: string) {
  localStorage.setItem(storageKey, JSON.stringify({ snapshot: { revision, value: null }, pending: false }))
}

export function useAccountDraft<T>(
  path: string,
  storageKey: string | null,
  schema: z.ZodType<Snapshot<T>>,
  hasContent: (value: T) => boolean,
  paused: boolean,
) {
  const [editor, setEditor] = useState<{ key: string; state: Editor<T> } | null>(null)
  const controller = useRef<{
    update: (next: SetStateAction<T | null>) => void
    submitted: (revision: string) => void
    resume: () => void
  } | null>(null)
  const settings = useRef({ hasContent, paused })
  settings.current = { hasContent, paused }

  useEffect(() => {
    if (!storageKey) return
    const key = storageKey
    const cacheSchema = z.object({ snapshot: schema, pending: z.boolean() })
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
    let value = cache.snapshot.value
    const publish = () => {
      if (active) setEditor({ key, state: {
        value, ready: ready && !locked, message: [localError, syncMessage].filter(Boolean).join(' '),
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
            const body = method === 'DELETE' ? { revision: started.snapshot.revision } : started.snapshot
            remote = await fetchJson(path, schema, { ...draftWrite(method, body), signal })
          } catch (error) {
            if (!(error instanceof ApiError && error.status === 409)) throw error
            remote = schema.parse(error.body)
            conflict = true
          }
        } else remote = await fetchJson(path, schema, { signal })
        if (locked || generation !== at) return
        const remoteChanged = remote.revision !== started.snapshot.revision ||
          (remote.value === null && started.snapshot.value !== null)
        if (conflict || cache === started) {
          if (ready && remoteChanged && (!started.pending || conflict)) {
            syncMessage = remote.value === null
              ? 'This draft was cleared in another browser.'
              : 'Loaded the latest draft from your account.'
          } else syncMessage = ''
          if (conflict || (!started.pending && remoteChanged)) value = remote.value
          cache = { snapshot: remote, pending: false }
        } else {
          // An edit arrived while a receipt was in flight. Advance its base
          // only when this request was the write that created that revision.
          if (started.pending || !remoteChanged) {
            cache = { ...cache, snapshot: { ...cache.snapshot, revision: remote.revision } }
            again = true
          } else {
            value = remote.value
            cache = { snapshot: remote, pending: false }
            syncMessage = remote.value === null
              ? 'This draft was cleared in another browser.'
              : 'Loaded the latest draft from your account.'
          }
        }
        remember()
      } catch (error) {
        if (generation !== at || locked) return
        if (isUnavailableResourceError(error)) {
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
    const authLost = () => {
      locked = true
      value = null
      publish()
    }
    controller.current = {
      update(next) {
        if (locked || !ready) return
        value = typeof next === 'function' ? (next as (current: T | null) => T | null)(value) : next
        const content = value !== null && settings.current.hasContent(value) ? value : null
        if (content !== cache.snapshot.value) {
          cache = { snapshot: { ...cache.snapshot, value: content }, pending: true }
          syncMessage = ''
          remember()
          schedule()
        }
        publish()
      },
      submitted(revision) {
        ++generation
        window.clearTimeout(timer)
        value = null
        cache = { snapshot: { revision, value: null }, pending: false }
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
      window.removeEventListener('vector:auth-lost', authLost)
      document.removeEventListener('visibilitychange', wake)
      if (cache.pending) void sync()
    }
  }, [path, schema, storageKey])

  useEffect(() => { if (!paused) controller.current?.resume() }, [paused])
  return {
    ...(editor?.key === storageKey ? editor.state : loading),
    update: (next: SetStateAction<T | null>) => controller.current?.update(next),
    submitted: (revision: string) => controller.current?.submitted(revision),
  }
}
