import { useEffect, useState, type FormEvent } from 'react'
import { fetchJson, useApiResource } from '../../../app/api-client'
import { workspaceSearchSchema } from '../../search/ui/data'
import { requestReceipt, type CustomerRequest, type WorkTarget } from '../request-schema'

export function RequestMove({ request, onSaved, onCancel }: {
  request: CustomerRequest
  onSaved: () => void
  onCancel: () => void
}) {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [target, setTarget] = useState<WorkTarget | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [query])

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || !target) return
    setSaving(true)
    setError('')
    try {
      await fetchJson('/api/customer-requests/' + request.id, requestReceipt, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target, expectedVersion: request.version }),
      })
      onSaved()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The request could not be moved.')
    } finally {
      setSaving(false)
    }
  }

  return <form className="customer-form" onSubmit={save} aria-label="Move customer request">
    <fieldset className="customer-form" disabled={saving}>
      <label>Find an issue or project
        <input autoFocus value={query} onChange={event => {
          setQuery(event.target.value)
          setTarget(null)
        }} />
      </label>
      {search && search === query.trim() && <MoveChoices search={search} source={request.target} target={target} onSelect={setTarget} />}
      {error && <p role="alert">{error}</p>}
      <div className="customer-actions">
        <button type="submit" disabled={!target}>{saving ? 'Moving…' : 'Move request'}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </fieldset>
  </form>
}

function MoveChoices({ search, source, target, onSelect }: {
  search: string
  source: WorkTarget
  target: WorkTarget | null
  onSelect: (target: WorkTarget | null) => void
}) {
  const found = useApiResource('/api/search?q=' + encodeURIComponent(search), workspaceSearchSchema)
  if (found.error) return <p role="alert">Work items could not be loaded. <button type="button" onClick={found.reload}>Retry</button></p>
  if (!found.data) return <p role="status">Searching…</p>
  const choices = [
    ...found.data.issues.map(issue => ({ kind: 'issue' as const, id: issue.id, name: issue.identifier + ' · ' + issue.title })),
    ...found.data.projects.map(project => ({ kind: 'project' as const, id: project.id, name: project.name })),
  ].filter(item => item.kind !== source.kind || item.id !== source.id)
  if (!choices.length) return <p>No matching issues or projects.</p>
  return <label>Move to
    <select value={target?.id ?? ''} onChange={event => {
      const next = choices.find(item => item.id === event.target.value)
      onSelect(next ? { id: next.id, kind: next.kind } : null)
    }}>
      <option value="">Choose a destination</option>
      {choices.map(item => <option key={item.kind + item.id} value={item.id}>{item.name}</option>)}
    </select>
  </label>
}
