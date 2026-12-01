import { useState, type FormEvent } from 'react'
import type { Administration } from '../../administration/schema'
import { useAdministrationCall } from '../../settings/ui/admin/administration'
import { issueTypeIcons, type IssueTypeDefinition } from '../issue-type-schema'

export function TeamIssueTypes({ team, editable }: { team: Administration['teams'][number]; editable: boolean }) {
  const call = useAdministrationCall()
  const [settings, setSettings] = useState(team.issueTypes)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const updateType = (type: IssueTypeDefinition) => setSettings(current => ({
    ...current, types: current.types.map(item => item.key === type.key ? type : item),
  }))
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      await call(`/api/settings/teams/${team.id}/issue-types`, 'PATCH', { expected: team.issueTypes, settings })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Issue types could not be saved.')
    } finally {
      setPending(false)
    }
  }
  return <form className="team-issue-types" onSubmit={save}>
    <h3>Issue types</h3>
    <fieldset disabled={!editable || pending}>
      <label><input type="checkbox" checked={settings.enabled}
        onChange={event => setSettings({ ...settings, enabled: event.target.checked })} /> Enable issue types</label>
      {settings.enabled && settings.types.map(type => <fieldset key={type.key} className="team-issue-type">
        <legend><span aria-hidden="true">{issueTypeIcons[type.key]} </span>{type.name}</legend>
        <label>Type name<input required maxLength={60} value={type.name}
          onChange={event => updateType({ ...type, name: event.target.value })} /></label>
        {team.customFields.map(field => <label key={field.id}>
          <input type="checkbox" checked={type.requiredFieldIds.includes(field.id)}
            onChange={event => updateType({ ...type, requiredFieldIds: event.target.checked
              ? [...type.requiredFieldIds, field.id] : type.requiredFieldIds.filter(id => id !== field.id) })} />
          Require {field.name}
        </label>)}
      </fieldset>)}
    </fieldset>
    {editable && <button type="submit" className="button-ink"
      disabled={pending || JSON.stringify(settings) === JSON.stringify(team.issueTypes)}>Save issue types</button>}
    {error && <p className="confirm-error" role="alert">{error}</p>}
  </form>
}
