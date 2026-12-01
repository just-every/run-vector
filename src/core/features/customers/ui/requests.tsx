import { Link, useRouteContext } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { useApiResource } from '../../../app/api-client'
import { useHydrated } from '../../../app/initial-resources'
import { useViewerTime } from '../../../app/viewer-time'
import { SafeMarkdown } from '../../markdown/ui/markdown'
import { isEditableTarget } from '../../search/ui/command-helpers'
import { canReadCustomers, canWriteCustomers } from '../permissions'
import { customerRequestsPath, requestList, type CustomerRequest, type RequestScope, type WorkTarget } from '../request-schema'
import { RequestForm } from './request-form'
import { RequestMove } from './request-move'
import './customers.css'

export function useCustomerRequests(scope: RequestScope) {
  return useApiResource(customerRequestsPath(scope), requestList, undefined, { abortPendingOnDispose: false })
}

export function WorkCustomerRequests({ target, onChanged }: { target: WorkTarget; onChanged: () => void }) {
  const { operator } = useRouteContext({ from: '/app' })
  if (!canReadCustomers(operator.role)) return null
  return <WorkRequests key={target.kind + target.id} target={target} writable={canWriteCustomers(operator.role)} onChanged={onChanged} />
}

function WorkRequests({ target, writable, onChanged }: { target: WorkTarget; writable: boolean; onChanged: () => void }) {
  const resource = useCustomerRequests(target)
  const hydrated = useHydrated()
  const usesControlShortcut = hydrated && navigator.platform.startsWith('Mac')
  const [adding, setAdding] = useState(false)
  useEffect(() => {
    if (!hydrated || !writable) return
    function handleShortcut(event: KeyboardEvent) {
      const shortcut = event.key.toLowerCase() === 'r' && !event.metaKey &&
        (usesControlShortcut ? event.ctrlKey && !event.altKey && !event.shiftKey : !event.ctrlKey && event.altKey && event.shiftKey)
      if (!shortcut || event.defaultPrevented || isEditableTarget(event.target instanceof HTMLElement ? event.target : null)) return
      event.preventDefault()
      setAdding(true)
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [hydrated, usesControlShortcut, writable])
  const changed = () => {
    resource.refreshAfterMutation()
    onChanged()
  }
  const count = new Set(resource.data?.requests.map(request => request.customerId)).size
  return <section className="customer-section customer-requests" aria-label="Customers">
    <h2>Customers{target.kind === 'project' && count > 0 ? ' · ' + count : ''}</h2>
    {writable && (adding
      ? <RequestForm target={target} onCancel={() => setAdding(false)} onSaved={() => {
        setAdding(false)
        changed()
      }} />
      : <button type="button" aria-keyshortcuts={hydrated ? (usesControlShortcut ? 'Control+R' : 'Alt+Shift+R') : undefined}
        onClick={() => setAdding(true)}>Add customer request</button>)}
    <RequestResults resource={resource} scope={target} writable={writable} onChanged={changed} />
  </section>
}

export function RequestResults({ resource, scope, writable, onChanged }: {
  resource: ReturnType<typeof useCustomerRequests>
  scope: RequestScope
  writable: boolean
  onChanged: () => void
}) {
  const [moving, setMoving] = useState<string | null>(null)
  const { formatInstant } = useViewerTime()
  if (resource.error) return <p role="alert">Customer requests could not be loaded. <button type="button" onClick={resource.reload}>Retry</button></p>
  if (!resource.data) return <p role="status">Loading customer requests…</p>
  const { requests, hiddenCount } = resource.data
  return <>
    {!requests.length && hiddenCount === 0 && <p>No customer requests yet.</p>}
    {hiddenCount > 0 && <p>{hiddenCount} {hiddenCount === 1 ? 'request on a work item' : 'requests on work items'} you can’t access.</p>}
    {requests.length > 0 && <ul className="customer-list">
      {requests.map(request => <li key={request.id}>
        {scope.kind !== 'customer' && <Link to="/app/customers/$customerId" params={{ customerId: request.customerId }}>{request.customerName}</Link>}
        {(scope.kind !== request.target.kind || scope.id !== request.target.id) && <p><RequestTargetLink target={request.target} /></p>}
        <SafeMarkdown>{request.words}</SafeMarkdown>
        <small className="customer-muted">
          {request.actorName ?? 'Former member'} · <time dateTime={request.createdAt}>{formatInstant(request.createdAt)}</time>
        </small>
        {(request.contactName || request.contactEmail || request.sourceUrl) && <p>
          {[request.contactName, request.contactEmail].filter(Boolean).join(' · ')}
          {request.sourceUrl && <>{(request.contactName || request.contactEmail) && ' · '}<a href={request.sourceUrl} rel="noreferrer" target="_blank">Source link</a></>}
        </p>}
        {writable && (moving === request.id
          ? <RequestMove request={request} onCancel={() => setMoving(null)} onSaved={() => {
            setMoving(null)
            onChanged()
          }} />
          : <div><button type="button" onClick={() => setMoving(request.id)}>Move request</button></div>)}
      </li>)}
    </ul>}
  </>
}

export function RequestTargetLink({ target }: { target: CustomerRequest['target'] }) {
  return target.kind === 'issue' && target.identifier
    ? <Link to="/app/issues/$identifier" params={{ identifier: target.identifier }}>{target.identifier} · {target.title}</Link>
    : <Link to="/app/projects/$projectId" params={{ projectId: target.id }}>{target.title}</Link>
}
