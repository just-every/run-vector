import { z } from 'zod'
import { parseNewIssueDraft } from '../issues/ui/new-issue-draft'

export const issueDraftSchema = z.unknown().transform((value, context) => {
  const draft = parseNewIssueDraft(value)
  if (draft) return draft
  context.addIssue({ code: 'custom', message: 'Invalid new-issue draft.' })
  return z.NEVER
})

export const draftSubmissionHeader = 'x-vector-submit-draft'
export const commentDraftSchema = z.string().max(100_000)
export const draftRevisionSchema = z.uuid().nullable()
export const emptyDraft = { revision: null, value: null } as const
export const draftSnapshotSchema = <S extends z.ZodType>(schema: S) => z.object({
  revision: draftRevisionSchema,
  value: schema.nullable(),
})
export const issueDraftSnapshot = draftSnapshotSchema(issueDraftSchema)
export const commentDraftSnapshot = draftSnapshotSchema(commentDraftSchema)
export const draftListSchema = z.object({
  drafts: z.array(z.object({
    identifier: z.string().nullable(),
    team: z.string().nullable(),
    title: z.string(),
    updatedAt: z.iso.datetime(),
    revision: z.uuid(),
  })),
})
