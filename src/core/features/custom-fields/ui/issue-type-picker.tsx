import { issueTypeIcons, type IssueTypeDefinition, type IssueTypeKey } from '../issue-type-schema'

export function IssueTypePicker({ types, value, disabled, onChange }: {
  types: IssueTypeDefinition[]
  value: IssueTypeKey | null
  disabled?: boolean
  onChange: (key: IssueTypeKey | null) => void
}) {
  return <label>
    <span className="issue-property-name">Issue type</span>
    <select aria-label="Issue type" value={value ?? ''} disabled={disabled}
      onChange={event => onChange(types.find(type => type.key === event.target.value)?.key ?? null)}>
      <option value="">No type</option>
      {types.map(type => <option key={type.key} value={type.key}>{issueTypeIcons[type.key]} {type.name}</option>)}
    </select>
  </label>
}
