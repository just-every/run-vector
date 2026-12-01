import { z } from 'zod'

const id = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
const name = z.string().trim().min(1).max(120)
const description = z.string().trim().max(2000)
export const fieldTypes = ['single_select', 'text', 'number'] as const
const unit = z.string().trim().min(1).max(40)
const distinct = (options: { name: string }[]) =>
  new Set(options.map(option => option.name.toLocaleLowerCase())).size === options.length
const options = <T extends z.ZodType<{ name: string }>>(option: T) =>
  z.array(option).min(1).max(50).refine(distinct, 'Option names must be unique.')

const definition = { name, description: description.default('') }
export const fieldCreateSchema = z.discriminatedUnion('type', [
  z.strictObject({ ...definition, type: z.literal('single_select'), options: options(z.strictObject({ name })) }),
  z.strictObject({ ...definition, type: z.literal('text') }),
  z.strictObject({ ...definition, type: z.literal('number'),
    unit: unit.refine(value => !value.includes('\0'), 'A unit cannot contain a null character.').optional() }),
])

/** Existing options are named by id, in their current order; new options have no id and go last. */
export const fieldUpdateSchema = z.object({
  expectedVersion: z.number().int().positive(),
  name: name.optional(),
  description: description.optional(),
  options: options(z.object({ id: id.optional(), name }).strict()).optional(),
}).strict().refine(value => Object.keys(value).length > 1, 'At least one change is required.')

export const fieldOptionSchema = z.object({ id: z.string(), name: z.string() })
/** One team field as Settings, /api/v1/metadata and the issue detail pane read it. */
export const customFieldSchema = z.object({
  id: z.string(),
  teamId: z.string(),
  name: z.string(),
  description: z.string(),
  type: z.enum(fieldTypes),
  unit: unit.nullable(),
  version: z.number(),
  options: z.array(fieldOptionSchema),
})

export type FieldCreateInput = z.output<typeof fieldCreateSchema>
export type FieldUpdateInput = z.output<typeof fieldUpdateSchema>
export type CustomField = z.output<typeof customFieldSchema>
