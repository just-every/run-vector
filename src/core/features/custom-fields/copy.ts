import type { DroppedCopyValue } from '../issue-copy/schema'
import { acceptsFieldValue, namedDefinitions, type CheckedFieldValues, type FieldValues } from './validation'

/** ISSUE-023 for typed team fields: a copy that stays in the field's team keeps the
 * same definition and value; a copy into another team drops the value
 * and reports it, since that team has no such field. Untyped legacy keys keep
 * their workspace-wide identity mapping. */
export async function mapCopiedFieldValues(db: D1Database, identifier: string, values: FieldValues, teamId: string) {
  const { definitions, options } = await namedDefinitions(db, Object.keys(values))
  const mapped: FieldValues = {}, checked: CheckedFieldValues = {}
  const mappings: { from: string; to: string | null }[] = [], dropped: DroppedCopyValue[] = []
  for (const [key, value] of Object.entries(values)) {
    const definition = definitions.find(row => row.id === key)
    if (!definition) {
      mapped[key] = value
      mappings.push({ from: key, to: key })
      continue
    }
    if (definition.team_id === teamId && acceptsFieldValue(definition, value, options)) {
      mapped[key] = value
      checked[key] = value
      mappings.push({ from: key, to: key })
      continue
    }
    const option = definition.name && options.find(row => row.field_id === key && row.id === value)
    mappings.push({ from: key, to: null })
    dropped.push({
      identifier, field: `customFields.${key}`, value,
      reason: definition.name === null ? 'The destination team does not have this custom field.' : definition.team_id === teamId
        ? `The original ${definition.name} ${definition.type === 'single_select' ? 'option' : 'value'} is unavailable.`
        : `The destination team has no ${definition.name} field; ${option ? option.name : 'its value'} stays on the original issue only.`,
    })
  }
  return { values: mapped, checked, mappings, dropped }
}
