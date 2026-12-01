import { useState } from 'react'
import { useApiResource } from '../../../app/api-client'
import { administrationSchema } from '../../administration/schema'
import { IssueFieldPicker } from '../../custom-fields/ui/issue-field-picker'
import { IssueTypePicker } from '../../custom-fields/ui/issue-type-picker'
import type { IssueTypeKey } from '../../custom-fields/issue-type-schema'
import type { JiraIssueTypeMapping } from '../import/types'

export function JiraTypeMapping({ teamId, mappings, busy, onChange }: {
  teamId: string
  busy: boolean
  mappings: Record<string, JiraIssueTypeMapping>
  onChange: (mappings: Record<string, JiraIssueTypeMapping>) => void
}) {
  const { data, error } = useApiResource('/api/metadata', administrationSchema)
  const team = data?.teams.find(team => team.id === teamId)
  const [source, setSource] = useState('')
  const [target, setTarget] = useState<IssueTypeKey | null>(null)
  const [fields, setFields] = useState<Record<string, string>>({})
  const selected = team?.issueTypes.types.find(type => type.key === target)
  const required = team?.customFields.filter(field => selected?.requiredFieldIds.includes(field.id)) ?? []
  return <fieldset disabled={busy}>
    <legend>Jira issue type mappings</legend>
    {error && <p role="alert">{error.message}</p>}
    {!team?.issueTypes.enabled ? <p>Choose a default team with issue types enabled to map Jira types.</p> : <>
      <label>Jira issue type<input value={source} maxLength={300} onChange={event => setSource(event.target.value)} /></label>
      <IssueTypePicker types={team.issueTypes.types} value={target} onChange={type => { setTarget(type); setFields({}) }} />
      {required.length > 0 && <p>Choose the required values to use for every row with this Jira type.</p>}
      {required.map(field => <IssueFieldPicker key={field.id} field={field} value={fields[field.id]} disabled={false}
        onChange={option => setFields(current => ({ ...current, [field.id]: option }))} />)}
      <button type="button" disabled={!source.trim() || !target || required.some(field => !fields[field.id])}
        onClick={() => {
          if (!target) return
          onChange({ ...mappings, [source.trim()]: { type: target, customFields: fields } })
          setSource(''); setTarget(null); setFields({})
        }}>Confirm issue type mapping</button>
    </>}
    {Object.entries(mappings).map(([sourceType, mapping]) => <p key={sourceType}>
      {sourceType} → {team?.issueTypes.types.find(type => type.key === mapping.type)?.name ?? mapping.type}{' '}
      <button type="button" onClick={() => {
        const remaining = { ...mappings }; delete remaining[sourceType]; onChange(remaining)
      }}>Remove {sourceType} mapping</button>
    </p>)}
  </fieldset>
}
