import { useId } from 'react';
import { useApiResource } from '../../../app/api-client';
import { maxAnswerLength, requestFormsSchema, type IntakeFormDraft, type RequestForm } from '../schema';

const optionValue = (form: RequestForm) => `${form.id}:${form.version}`;

export function IntakeFormChoice({ teamId, draft, descriptionEdited, onChange }: {
  teamId: string;
  draft: IntakeFormDraft | null;
  descriptionEdited: boolean;
  onChange: (draft: IntakeFormDraft | null) => void;
}) {
  const hintId = useId();
  const resource = useApiResource('/api/intake/forms', requestFormsSchema, undefined, { abortPendingOnDispose: false });
  const available = resource.data?.filter(form => form.teamId === teamId) ?? [];
  const selected = draft ? optionValue(draft.form) : '';
  const stale = draft && !available.some(form => optionValue(form) === selected);
  return <>
    {resource.error && <p className="new-issue-message new-issue-message--error" role="alert">
      {resource.error.message} <button type="button" onClick={resource.reload}>Retry request forms</button>
    </p>}
    {resource.loading && <p role="status">Loading request forms…</p>}
    {(available.length > 0 || draft) && <label>
      Request form
      <select aria-label="Request form" value={selected} disabled={!resource.data} onChange={event => {
        const form = available.find(row => optionValue(row) === event.target.value);
        onChange(form ? {
          form,
          descriptionEdited: draft?.descriptionEdited || descriptionEdited,
          answers: draft?.form.id === form.id
            ? draft.answers.filter(answer => form.fields.some(field => field.label === answer.label))
            : [],
        } : null);
      }}>
        <option value="">General intake</option>
        {stale && <option value={selected} disabled>{draft.form.name} (previous version)</option>}
        {available.map(form => <option key={form.id} value={optionValue(form)}>{form.name}</option>)}
      </select>
    </label>}
    {draft?.form.helpText && <p>{draft.form.helpText}</p>}
    {draft?.form.fields.map((field, index) => {
      const help = `${hintId}-${index}`;
      return <div key={field.label}>
        <label>{field.label}{field.required && <span aria-hidden="true">Required</span>}
          <textarea required={field.required} aria-describedby={field.helpText ? help : undefined}
            rows={2} maxLength={maxAnswerLength} value={draft.answers.find(answer => answer.label === field.label)?.value ?? ''}
            onChange={event => onChange({ ...draft, answers: [
              ...draft.answers.filter(answer => answer.label !== field.label),
              { label: field.label, value: event.target.value },
            ] })}
          />
        </label>
        {field.helpText && <small className="field-hint" id={help}>{field.helpText}</small>}
      </div>;
    })}
  </>;
}
