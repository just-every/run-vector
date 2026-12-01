import { z } from 'zod'

export const customerId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
export const customerStatuses = ['Active', 'Trial', 'Churned'] as const
export const customerTiers = ['Enterprise', 'Growth', 'Starter'] as const
const domainLabel = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const domainPattern = new RegExp(`^(?:${domainLabel}\\.)+${domainLabel}$`)
const domain = z.string().trim().max(254).transform(value => value.toLowerCase().replace(/\.$/, ''))
  .pipe(z.string().max(253).regex(domainPattern).refine(value => /[a-z]/.test(value.split('.').at(-1)!)))
const domains = z.array(domain).min(1).max(25)
  .refine(values => values.length === new Set(values).size, 'Enter each domain once.')
  .transform(values => values.sort())
const contact = z.object({
  name: z.string().trim().min(1).max(200),
  email: z.string().trim().max(254).pipe(z.email()),
}).strict()
const wholeNumber = z.number().int().nonnegative().nullable()

const fields = {
  name: z.string().trim().min(1).max(200),
  domains,
  ownerOperatorId: customerId,
  status: z.enum(customerStatuses),
  tier: z.enum(customerTiers),
  employeeCount: wholeNumber,
  annualRevenueUsd: wholeNumber,
  contacts: z.array(contact).max(50),
}
export const newCustomer = z.object({
  ...fields,
  ownerOperatorId: customerId.optional(),
  status: fields.status.default('Active'),
  tier: fields.tier.default('Starter'),
  employeeCount: wholeNumber.default(null),
  annualRevenueUsd: wholeNumber.default(null),
  contacts: fields.contacts.default([]),
}).strict()
export const customerEdit = z.object(fields).partial().extend({ expectedVersion: z.number().int().positive() }).strict()

export const customerColumns = {
  ...fields,
  id: customerId,
  ownerOperatorId: customerId.nullable(),
  ownerName: z.string().nullable(),
  version: z.number(),
}
export const customerOptions = z.object({ owners: z.array(z.object({ id: customerId, name: z.string() })) })
export const customerSummary = z.object(customerColumns).omit({ contacts: true })
export const customersList = z.object({ customers: z.array(customerSummary) })

const value = z.union([z.string(), z.number(), z.null(), z.array(z.string()), z.array(contact)])
const activity = z.object({
  version: z.number(),
  actorOperatorId: customerId.nullable(),
  actorName: z.string().nullable(),
  occurredAt: z.string(),
  changes: z.array(z.object({ field: z.enum(Object.keys(fields) as Array<keyof typeof fields>), before: value, after: value })),
})
export const customerDetail = z.object({ ...customerColumns, activity: z.array(activity) })

export type NewCustomer = z.output<typeof newCustomer>
export type CustomerEdit = z.output<typeof customerEdit>
export type Customer = z.output<typeof customerDetail>
export type CustomerChange = Customer['activity'][number]['changes'][number]
