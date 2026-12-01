import { useState, type FormEvent } from 'react'
import { useHydrated } from '../../../app/initial-resources'
import { fetchJson } from '../../../app/api-client'
import { customerDetail, customerStatuses, customerTiers, type Customer, type NewCustomer } from '../schema'

type Owner = { id: string; name: string }
export function CustomerForm({ customer, owners, defaultOwner, onSaved, onCancel }: {
  customer?: Customer
  owners: Owner[]
  defaultOwner: string
  onSaved: (customer: Customer) => void | Promise<void>
  onCancel?: () => void
}) {
  const hydrated = useHydrated()
  const [contacts, setContacts] = useState(() => customer?.contacts.map((contact, key) => ({ ...contact, key })) ?? [])
  const [contactKey, setContactKey] = useState(contacts.length)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const currentOwner = customer ? customer.ownerOperatorId : defaultOwner
  const currentOwnerUnavailable = currentOwner && !owners.some(owner => owner.id === currentOwner)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const field = (key: string) => String(data.get(key) ?? '')
    const integer = (key: string) => field(key) === '' ? null : Number(field(key))
    const input: NewCustomer = {
      name: field('name'),
      domains: field('domains').split(/[\s,]+/).filter(Boolean),
      ownerOperatorId: field('owner') || undefined,
      status: field('status') as Customer['status'],
      tier: field('tier') as Customer['tier'],
      employeeCount: integer('size'),
      annualRevenueUsd: integer('revenue'),
      contacts: contacts.map(({ name, email }) => ({ name, email })),
    }
    setBusy(true)
    setError('')
    try {
      const saved = await fetchJson(customer ? '/api/customers/' + customer.id : '/api/customers', customerDetail, {
        method: customer ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(customer ? { ...input, expectedVersion: customer.version } : input),
      })
      await onSaved(saved)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The customer could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  function changeContact(key: number, field: 'name' | 'email', value: string) {
    setContacts(current => current.map(contact => contact.key === key ? { ...contact, [field]: value } : contact))
  }

  return <form onSubmit={save}>
    <fieldset className="customer-form" disabled={!hydrated || busy}>
      <div className="customer-fields">
        <label>Company name<input name="name" required maxLength={200} defaultValue={customer?.name} /></label>
        <label>Owner
          <select name="owner" required={!customer} defaultValue={currentOwner ?? ''}>
            {!currentOwner && <option value="">Unassigned</option>}
            {currentOwnerUnavailable && <option value={currentOwner}>{customer?.ownerName ?? 'Former member'}</option>}
            {owners.map(owner => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
          </select>
        </label>
        <label>Status<select name="status" defaultValue={customer?.status ?? 'Active'}>
          {customerStatuses.map(status => <option key={status}>{status}</option>)}
        </select></label>
        <label>Tier<select name="tier" defaultValue={customer?.tier ?? 'Starter'}>
          {customerTiers.map(tier => <option key={tier}>{tier}</option>)}
        </select></label>
        <label>Employee count<input name="size" type="number" min="0" max={Number.MAX_SAFE_INTEGER} step="1" defaultValue={customer?.employeeCount ?? ''} /></label>
        <label>Annual revenue (USD)<input name="revenue" type="number" min="0" max={Number.MAX_SAFE_INTEGER} step="1" defaultValue={customer?.annualRevenueUsd ?? ''} /></label>
      </div>
      <label>Company domains
        <textarea name="domains" required rows={3} defaultValue={customer?.domains.join('\n')} aria-describedby="customer-domain-help" />
      </label>
      <p className="customer-muted" id="customer-domain-help">Separate domains with commas or new lines.</p>
      <fieldset className="customer-contacts">
        <legend>Contacts</legend>
        {contacts.map(({ key, name, email }, index) => <div className="customer-contact" key={key}>
          <label>Contact {index + 1} name<input required maxLength={200} value={name} onChange={event => changeContact(key, 'name', event.target.value)} /></label>
          <label>Contact {index + 1} email<input type="email" required maxLength={254} value={email} onChange={event => changeContact(key, 'email', event.target.value)} /></label>
          <button type="button" onClick={() => setContacts(current => current.filter(contact => contact.key !== key))}>Remove contact {index + 1}</button>
        </div>)}
        <button type="button" disabled={contacts.length >= 50} onClick={() => {
          setContacts(current => [...current, { key: contactKey, name: '', email: '' }])
          setContactKey(key => key + 1)
        }}>Add contact</button>
      </fieldset>
      <div className="customer-actions">
        <button className="customer-primary" type="submit">{customer ? 'Save customer' : 'Create customer'}</button>
        {onCancel && <button type="button" onClick={onCancel}>Cancel</button>}
      </div>
      {error && <p role="alert">{error}</p>}
    </fieldset>
  </form>
}
