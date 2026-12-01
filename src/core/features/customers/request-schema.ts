import { z } from 'zod'
import { isSafeHttpsUrl } from '../links/schema'
import { customerId, newCustomer } from './schema'

export const workTarget = z.object({ kind: z.enum(['issue', 'project']), id: customerId }).strict()
export const requestScope = workTarget.extend({ kind: z.enum(['issue', 'project', 'customer']) })
export const newRequest = z.object({
  target: workTarget,
  customer: z.union([z.object({ id: customerId }).strict(), newCustomer]),
  words: z.string().min(1).max(20_000).refine(words => words.trim().length > 0, 'Enter the customer’s words.'),
  contactName: z.string().trim().min(1).max(200).optional(),
  contactEmail: z.string().trim().max(254).pipe(z.email()).optional(),
  sourceUrl: z.string().trim().max(2000).refine(isSafeHttpsUrl, 'Enter a valid HTTPS source link.').optional(),
}).strict()
export const moveRequest = z.object({
  target: workTarget,
  expectedVersion: z.number().int().positive(),
}).strict()

const projectedTarget = workTarget.extend({ title: z.string(), identifier: z.string().nullable() })
const projectedRequest = z.object({
  id: customerId,
  customerId,
  customerName: z.string(),
  words: z.string(),
  contactName: z.string().nullable(),
  contactEmail: z.string().nullable(),
  sourceUrl: z.string().refine(isSafeHttpsUrl).nullable(),
  actorName: z.string().nullable(),
  createdAt: z.string(),
  version: z.number(),
  target: projectedTarget,
})
export const requestList = z.object({
  requests: z.array(projectedRequest),
  hiddenCount: z.number().int().nonnegative(),
  history: z.array(z.object({
    id: customerId,
    kind: z.enum(['added', 'moved']),
    actorName: z.string().nullable(),
    occurredAt: z.string(),
    target: projectedTarget,
  })),
})
export const requestReceipt = z.object({ id: customerId, version: z.number().int().positive() })

export type WorkTarget = z.output<typeof workTarget>
export type RequestScope = z.output<typeof requestScope>
export type NewRequest = z.output<typeof newRequest>
export type MoveRequest = z.output<typeof moveRequest>
export type CustomerRequest = z.output<typeof projectedRequest>
export type RequestList = z.output<typeof requestList>

export function customerRequestsPath({ kind, id }: RequestScope) {
  return '/api/customer-requests?' + new URLSearchParams({ kind, id })
}
