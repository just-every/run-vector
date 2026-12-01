import { z } from 'zod'
import { roles } from '../features/roles/matrix'
import { themeChoiceSchema } from '../features/settings/appearance-schema'

export const navigationPageSchema = z.object({
  id: z.string(), name: z.string(), role: z.enum(roles), editorConfigured: z.boolean(), theme: themeChoiceSchema,
  resources: z.record(z.string(), z.json()),
})
type Page = z.output<typeof navigationPageSchema>
let pending: { href: string; page: Page } | null = null

/** Transfer a fresh projection to its immediate, equivalent navigation. */
export function offerNavigationReceipt(href: string, page: Page) {
  const receipt = { href, page }
  pending = receipt
  return () => { if (pending === receipt) pending = null }
}
export function takeNavigationReceipt(href: string): Page | null {
  if (typeof window === 'undefined') return null
  const receipt = pending
  pending = null
  return receipt?.href === href ? receipt.page : null
}
