import { z } from 'zod'
import { parseNewIssueDraft } from '../issues/ui/new-issue-draft'

export const issueDraftSchema = z.unknown().transform((value, context) => {
  const draft = parseNewIssueDraft(value)
  if (draft && draft.title.length <= 500 && draft.description.length <= 100_000) return draft
  context.addIssue({ code: 'custom', message: 'Invalid new-issue draft.' })
  return z.NEVER
})

export const draftOwnerHeader = 'x-vector-draft-owner'
export const draftAccountPath = (path: string, operatorId: string) =>
  path + '?draftOwner=' + encodeURIComponent(operatorId)
export const draftSubmissionHeader = 'x-vector-submit-draft'
export function submittedDraftRevision(header: string | undefined) {
  return z.uuid().safeParse(header).data
}
export const newIssueDraftPath = '/api/drafts/new-issue'
export const commentDraftPath = (identifier: string) => '/api/drafts/comments/' + encodeURIComponent(identifier)
export const commentDraftKey = (operatorId: string, issueId: string) => `vector:comment-draft:${operatorId}:${issueId}`
export const commentDraftSchema = z.string().max(100_000)
export const draftRevisionSchema = z.uuid().nullable()
export const emptyDraft = { revision: null, clearedRevision: null, value: null } as const
export const draftSnapshotSchema = <S extends z.ZodType>(schema: S) => z.object({
  revision: draftRevisionSchema,
  clearedRevision: draftRevisionSchema.default(null),
  value: schema.nullable(),
})
export const issueDraftSnapshot = draftSnapshotSchema(issueDraftSchema)
export const commentDraftSnapshot = draftSnapshotSchema(commentDraftSchema)
export const draftListSchema = z.object({
  workspaceId: z.string(),
  drafts: z.array(z.object({
    identifier: z.string().nullable(),
    issueId: z.string().nullable(),
    team: z.string().nullable(),
    title: z.string(),
    updatedAt: z.iso.datetime(),
    revision: z.uuid(),
  })),
})
