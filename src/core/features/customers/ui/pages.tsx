import { useState } from 'react'
import { Link, useNavigate, useRouteContext } from '@tanstack/react-router'
import { useApiResource } from '../../../app/api-client'
import { FailedResource } from '../../../app/ui/resource-state'
import { canReadCustomers, canWriteCustomers } from '../permissions'
import { customerDetail, customerOptions, customersList } from '../schema'
import { CustomerForm } from './form'
import { CustomerActivity, formatCount, formatRevenue } from './activity'
import { RequestResults, useCustomerRequests } from './requests'
import './customers.css'

export function CustomersPage() {
  const { operator } = useRouteContext({ from: '/app' })
  return canReadCustomers(operator.role) ? <CustomerList /> : <Denied />
}

function CustomerList() {
  const { operator } = useRouteContext({ from: '/app' })
  const list = useApiResource('/api/customers', customersList)
  if (list.error) return <FailedResource kind="customer list" retry={list.reload} />
  return <main className="customer-page">
    <header>
      <h1>Customers</h1>
      {canWriteCustomers(operator.role) && <Link className="customer-primary" to="/app/customers/new">Create customer</Link>}
    </header>
    {!list.data ? <p role="status">Loading customers…</p>
      : list.data.customers.length === 0 ? <p>No customers yet.</p>
      : <ul className="customer-list customer-directory">
        {list.data.customers.map(customer => <li key={customer.id}>
          <Link to="/app/customers/$customerId" params={{ customerId: customer.id }}>
            <span><strong>{customer.name}</strong><small>{customer.domains.join(', ')}</small></span>
            <span className="customer-list-meta">
              <span>{customer.ownerName ?? 'Unassigned'}</span>
              <span>{customer.status} · {customer.tier}</span>
              {customer.employeeCount !== null && <span>{formatCount.format(customer.employeeCount)} employees</span>}
              <span>{customer.annualRevenueUsd === null ? '—' : formatRevenue.format(customer.annualRevenueUsd)}</span>
            </span>
          </Link>
        </li>)}
      </ul>}
  </main>
}

export function NewCustomerPage() {
  const { operator } = useRouteContext({ from: '/app' })
  return canWriteCustomers(operator.role) ? <CreateCustomer /> : <Denied />
}

function CreateCustomer() {
  const { operator } = useRouteContext({ from: '/app' })
  const owners = useApiResource('/api/customers/options', customerOptions)
  const navigate = useNavigate()
  if (owners.error) return <FailedResource kind="owner list" retry={owners.reload} />
  return <main className="customer-page">
    <Link to="/app/customers">Customers</Link>
    <header><h1>Create customer</h1></header>
    {!owners.data ? <p role="status">Loading owners…</p>
      : <CustomerForm owners={owners.data.owners} defaultOwner={operator.id}
        onSaved={customer => navigate({ to: '/app/customers/$customerId', params: { customerId: customer.id } })} />}
  </main>
}

export function CustomerPage({ id }: { id: string }) {
  const { operator } = useRouteContext({ from: '/app' })
  return canReadCustomers(operator.role) ? <CustomerRecord key={id} id={id} /> : <Denied />
}

function CustomerRecord({ id }: { id: string }) {
  const { operator } = useRouteContext({ from: '/app' })
  const record = useApiResource('/api/customers/' + encodeURIComponent(id), customerDetail)
  const owners = useApiResource('/api/customers/options', customerOptions)
  const scope = { kind: 'customer' as const, id }
  const requests = useCustomerRequests(scope)
  const [editing, setEditing] = useState(false)
  const customer = record.data
  if (!customer || record.error) return record.error ? <FailedResource kind="customer" retry={record.reload} />
    : <main className="customer-page"><p role="status">Loading customer…</p></main>

  const members = new Map(owners.data?.owners.map(owner => [owner.id, owner.name]))
  if (customer.ownerOperatorId && customer.ownerName) members.set(customer.ownerOperatorId, customer.ownerName)
  return <main className="customer-page">
    <Link to="/app/customers">Customers</Link>
    <header>
      <h1>{customer.name}</h1>
      {canWriteCustomers(operator.role) && !editing && <button type="button" onClick={() => setEditing(true)}>Edit customer</button>}
    </header>
    {editing && <section className="customer-section" aria-label="Edit customer">
      {owners.error ? <p role="alert">The owner list could not be loaded. <button type="button" onClick={owners.reload}>Retry</button></p>
        : !owners.data ? <p role="status">Loading owners…</p>
        : <CustomerForm key={customer.version} customer={customer} owners={owners.data.owners} defaultOwner={operator.id}
          onCancel={() => setEditing(false)} onSaved={saved => {
            record.publishReceipt(() => saved)
            setEditing(false)
          }} />}
    </section>}
    <section className="customer-section" aria-label="Customer details">
      <dl className="customer-facts">
        <div><dt>Domains</dt><dd>{customer.domains.join(', ')}</dd></div>
        <div><dt>Owner</dt><dd>{customer.ownerName ?? 'Unassigned'}</dd></div>
        <div><dt>Status</dt><dd>{customer.status}</dd></div>
        <div><dt>Tier</dt><dd>{customer.tier}</dd></div>
        <div><dt>Employee count</dt><dd>{customer.employeeCount === null ? '—' : formatCount.format(customer.employeeCount)}</dd></div>
        <div><dt>Annual revenue (USD)</dt><dd>{customer.annualRevenueUsd === null ? '—' : formatRevenue.format(customer.annualRevenueUsd)}</dd></div>
      </dl>
    </section>
    <section className="customer-section" aria-labelledby="customer-contacts">
      <h2 id="customer-contacts">Contacts</h2>
      {customer.contacts.length ? <ul className="customer-list">
        {customer.contacts.map(({ name, email }, index) => <li key={index}><strong>{name}</strong> · {email}</li>)}
      </ul> : <p>No contacts yet.</p>}
    </section>
    <section className="customer-section customer-requests" aria-label="Customer requests">
      <h2>Requests</h2>
      <RequestResults resource={requests} scope={scope} writable={canWriteCustomers(operator.role)} onChanged={requests.reload} />
    </section>
    <CustomerActivity activity={customer.activity} members={members} requests={requests.error ? [] : requests.data?.history ?? []} />
  </main>
}

function Denied() {
  return <main className="customer-page"><h1>Customers</h1><p>Your workspace role does not allow this action.</p></main>
}
