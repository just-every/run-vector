import { useState } from 'react'
import type { IssueTypeDefinition, IssueTypeKey } from '../issue-type-schema'
import type { CustomField } from '../schema'
import { IssueFieldPicker, withFieldValue } from './issue-field-picker'
import { IssueTypePicker } from './issue-type-picker'

type Values = Record<string, unknown>
type Draft = { type?: IssueTypeKey | null; fields: Record<string, string> }

export function IssueFieldProperties({ types, type, fields, values, disabled, save }: {
  types: IssueTypeDefinition[]
  type: IssueTypeKey | null
  fields: Pick<CustomField, 'id' | 'name' | 'options'>[]
  values: Values | null
  disabled: boolean
  save: (changes: Record<string, unknown>) => Promise<boolean>
}) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const activeType = draft?.type === undefined ? type : draft.type
  const activeValues = { ...values }
  for (const [id, option] of Object.entries(draft?.fields ?? {})) {
    if (option) activeValues[id] = option
    else delete activeValues[id]
  }
  const required = (key: IssueTypeKey | null) => types.find(type => type.key === key)?.requiredFieldIds ?? []
  const incomplete = (key: IssueTypeKey | null, input: Values) => required(key).some(id =>
    !fields.find(field => field.id === id)?.options.some(option => option.id === input[id]))
  const needsFields = incomplete(activeType, activeValues)

  function chooseType(key: IssueTypeKey | null) {
    if (draft || incomplete(key, activeValues)) setDraft({ type: key, fields: draft?.fields ?? {} })
    else void save({ issueType: key })
  }
  function chooseField(id: string, option: string) {
    if (draft || needsFields) setDraft({ ...draft, fields: { ...draft?.fields, [id]: option } })
    else void save({ customFields: withFieldValue(activeValues, id, option) })
  }
  async function saveDraft() {
    if (draft && await save({
      ...(activeType !== type ? { issueType: activeType } : {}),
      customFields: activeValues,
    })) setDraft(null)
  }

  return <>
    {types.length > 0 && <IssueTypePicker types={types} value={activeType} disabled={disabled} onChange={chooseType} />}
    {fields.map(field => (
      <IssueFieldPicker key={field.id} field={field} value={activeValues[field.id]}
        disabled={disabled || !values} required={required(activeType).includes(field.id)}
        onChange={option => chooseField(field.id, option)} />
    ))}
    {draft && <div className="issue-property-wide">
      <button type="button" disabled={disabled || needsFields} onClick={() => void saveDraft()}>Save type and fields</button>
      <button type="button" disabled={disabled} onClick={() => setDraft(null)}>Cancel</button>
    </div>}
  </>
}
