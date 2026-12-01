import { z } from 'zod'

export const issueTypeKey = z.enum(['bug', 'feature', 'task', 'epic'])
export type IssueTypeKey = z.output<typeof issueTypeKey>
export const issueTypeIcons = {
  bug: '◆',
  feature: '✦',
  task: '✓',
  epic: '⚑',
} as const

const fieldId = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/)
export const issueTypeDefinition = z.object({
  key: issueTypeKey,
  name: z.string().trim().min(1).max(60),
  requiredFieldIds: z.array(fieldId).max(50).refine(ids => new Set(ids).size === ids.length, 'Choose each field once.'),
}).strict()
export type IssueTypeDefinition = z.output<typeof issueTypeDefinition>

export const issueTypeSettings = z.object({
  enabled: z.boolean(),
  types: z.array(issueTypeDefinition).length(4).refine(types =>
    new Set(types.map(type => type.key)).size === 4 &&
    new Set(types.map(type => type.name.toLowerCase())).size === 4,
    'Use the four issue types with distinct names.'),
}).strict()

export const updateIssueTypeSettings = z.object({ settings: issueTypeSettings, expected: issueTypeSettings }).strict()

export type IssueTypeSettings = z.output<typeof issueTypeSettings>
export const defaultIssueTypeSettings: IssueTypeSettings = {
  enabled: false,
  types: issueTypeKey.options.map(key => ({
    key,
    name: key[0].toUpperCase() + key.slice(1),
    requiredFieldIds: [],
  })),
}

export function readIssueTypeSettings(json: string | null) {
  return json === null ? defaultIssueTypeSettings : issueTypeSettings.parse(JSON.parse(json))
}
