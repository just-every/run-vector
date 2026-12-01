import { useState, type FormEvent } from 'react'
import { fetchJson, useApiResource } from '../../../app/api-client'
import { customersList } from '../schema'
import { newRequest, requestReceipt, type WorkTarget } from '../request-schema'

export function RequestForm({ target, onSaved, onCancel }: {
  target: WorkTarget
  onSaved: () => void
  onCancel: () => void
}) {
  const customers = useApiResource('/api/customers', customersList)
  const [selection, setSelection] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const data = new FormData(event.currentTarget)
    const field = (name: string) => String(data.get(name) ?? '')
    const optional = (name: string) => field(name).trim() || undefined
    const input = newRequest.safeParse({
      target,
      customer: selection === 'new'
        ? { name: field('name'), domains: field('domains').split(/[\n,]+/).map(s => s.trim()).filter(Boolean) }
        : { id: selection },
      words: field('words'),
      contactName: optional('contactName'),
      contactEmail: optional('contactEmail'),
      sourceUrl: optional('sourceUrl'),
    })
    if (!input.success) {
      setError(input.error.issues[0].message)
      return
    }
    setSaving(true)
    setError('')
    try {
      await fetchJson('/api/customer-requests', requestReceipt, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input.data),
      })
      onSaved()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The customer request could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  return <form className="customer-form" onSubmit={save} aria-label="Add customer request">
    <fieldset className="customer-form" disabled={saving}>
      <label>Customer
        <select autoFocus required value={selection} onChange={event => setSelection(event.target.value)}>
          <option value="">Choose a customer</option>
          <option value="new">Create a customer</option>
          {customers.data?.customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name} · {customer.domains.join(', ')}</option>)}
        </select>
      </label>
      {customers.error && <p role="alert">The customer list could not be loaded. <button type="button" onClick={customers.reload}>Retry</button></p>}
      {customers.loading && <p role="status">Loading customers…</p>}
      {selection === 'new' && <div className="customer-fields">
        <label>Company name<input name="name" maxLength={200} required /></label>
        <label>Company domains<textarea name="domains" rows={2} required /></label>
      </div>}
      <label>Customer’s words<textarea name="words" rows={4} required maxLength={20_000} /></label>
      <div className="customer-fields">
        <label>Contact name (optional)<input name="contactName" maxLength={200} /></label>
        <label>Contact email (optional)<input type="email" name="contactEmail" maxLength={254} /></label>
      </div>
      <label>Source link (optional)<input type="url" name="sourceUrl" maxLength={2000} /></label>
      {error && <p role="alert">{error}</p>}
      <div className="customer-actions">
        <button type="submit" disabled={!selection}>{saving ? 'Saving…' : 'Save request'}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </fieldset>
  </form>
}
