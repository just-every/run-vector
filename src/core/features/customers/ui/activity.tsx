import { useViewerTime } from '../../../app/viewer-time'
import type { Customer, CustomerChange } from '../schema'
import type { RequestList } from '../request-schema'
import { RequestTargetLink } from './requests'

export const formatRevenue = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
export const formatCount = new Intl.NumberFormat('en-US')

const fieldNames = {
  name: 'Company name',
  domains: 'Domains',
  ownerOperatorId: 'Owner',
  status: 'Status',
  tier: 'Tier',
  employeeCount: 'Employee count',
  annualRevenueUsd: 'Annual revenue',
  contacts: 'Contacts',
} satisfies Record<CustomerChange['field'], string>

function describe(field: CustomerChange['field'], value: CustomerChange['before'], members: Map<string, string>) {
  if (value === null || value === '') return 'None'
  if (typeof value === 'number') return field === 'annualRevenueUsd' ? formatRevenue.format(value) : formatCount.format(value)
  if (Array.isArray(value)) return value.map(item => typeof item === 'string' ? item : `${item.name} (${item.email})`).join(', ') || 'None'
  if (field === 'ownerOperatorId') return members.get(value) ?? 'Former or inactive member'
  return value
}

export function CustomerActivity({ activity, members, requests }: {
  activity: Customer['activity']
  members: Map<string, string>
  requests: RequestList['history']
}) {
  const { formatInstant } = useViewerTime()
  const entries = [...activity, ...requests].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
  return <section className="customer-section" aria-labelledby="customer-activity">
    <h2 id="customer-activity">Activity</h2>
    <ol className="customer-list">
      {entries.map(event => <li key={'id' in event ? event.id : event.version}>
        <p className="customer-muted">
          {event.actorName ?? 'Former member'} · <time dateTime={event.occurredAt}>{formatInstant(event.occurredAt)}</time>
        </p>
        {'target' in event
          ? <p>{event.kind === 'added' ? 'Added a request to ' : 'Moved a request to '}<RequestTargetLink target={event.target} />.</p>
          : event.changes.length ? <ul>
            {event.changes.map(({ field, before, after }) => <li key={field}>
              <strong>{fieldNames[field]}</strong> changed from {describe(field, before, members)} to {describe(field, after, members)}.
            </li>)}
          </ul> : <p>Created customer.</p>}
      </li>)}
    </ol>
  </section>
}
