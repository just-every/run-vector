import { Link, useRouteContext } from '@tanstack/react-router'
import { useState } from 'react'
import type { z } from 'zod'
import { ApiError, fetchJson, useApiResource } from '../../app/api-client'
import { useViewerTime } from '../../app/viewer-time'
import { newIssueDraftKey } from '../issues/ui/new-issue-draft'
import { commentDraftKey, commentDraftPath, commentDraftSnapshot, draftAccountPath, draftListSchema, issueDraftSnapshot, newIssueDraftPath } from './schema'
import { draftWrite, rememberClearedDraft } from './use-account-draft'

type Draft = z.output<typeof draftListSchema>['drafts'][number]

export function DraftsPage() {
  const { operator } = useRouteContext({ from: '/app' })
  const { effectiveTimezone } = useViewerTime()
  const resource = useApiResource(draftAccountPath('/api/drafts', operator.id), draftListSchema, 4_000)
  const [discarding, setDiscarding] = useState<string | null>(null)
  const [error, setError] = useState('')
  const time = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: effectiveTimezone })

  async function discard(draft: Draft, workspaceId: string) {
    setDiscarding(draft.revision)
    setError('')
    try {
      const init = draftWrite('DELETE', { revision: draft.revision })
      const receipt = draft.identifier
        ? await fetchJson(draftAccountPath(commentDraftPath(draft.identifier), operator.id), commentDraftSnapshot, init)
        : await fetchJson(draftAccountPath(newIssueDraftPath, operator.id), issueDraftSnapshot, init)
      resource.publishReceipt(data => ({
        workspaceId,
        drafts: data?.drafts.filter(row => row.revision !== draft.revision) ?? [],
      }))
      if (receipt.revision) {
        const key = draft.issueId ? commentDraftKey(operator.id, draft.issueId) : newIssueDraftKey(workspaceId, operator.id)
        try {
          rememberClearedDraft(key, receipt.revision)
        } catch {
          setError('Draft discarded from your account. This browser could not update its local copy.')
        }
      }
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 409
        ? 'This draft changed in another browser. Review it before discarding.'
        : 'Could not discard this draft. Try again.')
    } finally {
      setDiscarding(null)
      resource.refreshAfterMutation()
    }
  }

  return (
    <main className="drafts-page">
      <h1>Drafts</h1>
      {resource.error && <p role="alert">Could not load drafts. <button type="button" onClick={resource.reload}>Try again</button></p>}
      {error && <p role="alert">{error}</p>}
      {resource.loading && <p role="status">Loading drafts…</p>}
      {resource.data && (resource.data.drafts.length === 0 ? <p>No drafts.</p> : (
        <ul className="drafts-list">
          {resource.data.drafts.map(draft => (
            <li key={draft.issueId ?? 'new-issue'}>
              <div>
                {draft.identifier ? (
                  <Link to="/app/issues/$identifier" params={{ identifier: draft.identifier }} hash="comment-composer">
                    Comment on {draft.identifier} · {draft.title}
                  </Link>
                ) : (
                  <Link to="/app/new-issue">{draft.title}</Link>
                )}
                <p>{draft.team && `${draft.team} · `}Last edited <time dateTime={draft.updatedAt}>{time.format(new Date(draft.updatedAt))}</time></p>
              </div>
              <button type="button" disabled={discarding !== null} aria-label={`Discard ${draft.identifier ? `comment on ${draft.identifier}` : draft.title}`}
                onClick={() => void discard(draft, resource.data!.workspaceId)}>
                {discarding === draft.revision ? 'Discarding…' : 'Discard'}
              </button>
            </li>
          ))}
        </ul>
      ))}
    </main>
  )
}
