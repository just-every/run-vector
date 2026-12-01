import { useId, useState } from 'react';
import type { CustomField } from '../schema';

export function IssueFieldInput({ field, value, disabled, onSave }: {
  field: CustomField;
  value: unknown;
  disabled: boolean;
  onSave: (value: string | number | null) => Promise<boolean>;
}) {
  const id = useId();
  const numeric = field.type === 'number';
  const hasValue = numeric ? typeof value === 'number' : typeof value === 'string';
  const current = hasValue ? String(value) : '';
  const [draft, setDraft] = useState<string | null>(null);
  const input = draft ?? current;
  async function save(next: string | number | null) {
    if (await onSave(next)) setDraft(null);
  }
  return <form className="issue-custom-value" onSubmit={event => {
    event.preventDefault();
    void save(numeric ? Number(input) : input);
  }}>
    <label htmlFor={id}>
      <span className="issue-property-name">{field.name}{field.unit && <> <span id={`${id}-unit`}>({field.unit})</span></>}</span>
      {numeric
        ? <input id={id} aria-label={`Issue ${field.name}`} aria-describedby={field.unit ? `${id}-unit` : undefined}
            type="number" step="any" required value={input} disabled={disabled} onChange={event => setDraft(event.target.value)} />
        : <textarea id={id} aria-label={`Issue ${field.name}`} rows={1} value={input} disabled={disabled} onChange={event => setDraft(event.target.value)} />}
    </label>
    <div className="issue-custom-value-actions">
      <button type="submit" className="button-text" aria-label={`Save ${field.name}`}
        disabled={disabled || input === current || (numeric && input === '')}>Save</button>
      {hasValue && <button type="button" className="button-text" aria-label={`Clear ${field.name}`}
        disabled={disabled} onClick={() => void save(null)}>Clear</button>}
    </div>
  </form>;
}
