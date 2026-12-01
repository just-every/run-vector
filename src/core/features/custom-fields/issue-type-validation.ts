import { IssueMutationError } from '../issues/errors'
import type { CustomField } from './schema'
import { namedDefinitions, type FieldValues } from './validation'
import type { IssueTypeKey, IssueTypeSettings } from './issue-type-schema'

export function validateIssueType(settings: IssueTypeSettings, key: IssueTypeKey, values: FieldValues,
  fields: (Pick<CustomField, 'id' | 'name'> & { options: { id: string }[] })[]) {
  if (!settings.enabled) throw new IssueMutationError('invalid_option', 'Enable issue types in team Settings before setting a type.')
  const type = settings.types.find(type => type.key === key)!
  for (const id of type.requiredFieldIds) {
    const field = fields.find(field => field.id === id)
    if (!field?.options.some(option => option.id === values[id]))
      throw new IssueMutationError('invalid_option', `${type.name} requires ${field?.name ?? 'a team custom field'}.`)
  }
}

// Repeat admission in the commit so a changed setting or required option cannot
// slip between validation and the write. The three expressions are bound values
// or SQL columns supplied by the caller.
export function currentIssueType(team: string, key: string, fields: string) {
  return `EXISTS(SELECT 1 FROM main.teams type_team
    JOIN json_each(type_team.issue_types_json, '$.types') type
    WHERE type_team.id=${team} AND json_extract(type_team.issue_types_json, '$.enabled')=1
    AND json_extract(type.value, '$.key')=${key}
    AND NOT EXISTS(SELECT 1 FROM json_each(type.value, '$.requiredFieldIds') required
      WHERE NOT EXISTS(SELECT 1 FROM json_each(${fields}) entry
        JOIN main.custom_field_definitions d ON d.id=entry.key AND d.team_id=type_team.id
        JOIN main.custom_field_options o ON o.field_id=d.id AND o.id=entry.value
        WHERE entry.key=required.value)))`
}

export async function admitIssueType(db: D1Database, settings: IssueTypeSettings, key: IssueTypeKey, values: FieldValues) {
  const required = settings.enabled ? settings.types.find(type => type.key === key)!.requiredFieldIds : []
  const { definitions, options } = await namedDefinitions(db, required)
  validateIssueType(settings, key, values, definitions.map(field => ({
    id: field.id, name: field.name, options: options.filter(option => option.field_id === field.id),
  })))
}
