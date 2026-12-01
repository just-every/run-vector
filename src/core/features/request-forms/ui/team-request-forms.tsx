import { useId, useState, type FormEvent } from 'react';
import { fetchJson, useApiResource } from '../../../app/api-client';
import { maxRequestFields, requestFormInputSchema, requestFormSchema, requestFormsSchema, type RequestForm, type RequestFormInput } from '../schema';

const blankForm: RequestFormInput = { name: '', helpText: '', descriptionTemplate: '', fields: [], published: false };

export function TeamRequestForms({ teamId }: { teamId: string }) {
  const path = `/api/settings/teams/${teamId}/request-forms`;
  const resource = useApiResource(path, requestFormsSchema, undefined, { abortPendingOnDispose: false });
  const [editing, setEditing] = useState<RequestForm | 'new' | null>(null);
  const [notice, setNotice] = useState('');
  return <section className="team-block" aria-label="Request forms">
    <h2 className="group-heading">Request forms</h2>
    <p className="field-hint">Published forms appear under New intake for people who can submit to this team.</p>
    {resource.error && <p role="alert">{resource.error.message} <button type="button" className="field-retry" onClick={resource.reload}>Retry</button></p>}
    {resource.loading && <p role="status">Loading request forms…</p>}
    {resource.data && <>
      {notice && <p role="status">{notice}</p>}
      {resource.data.length > 0 && <ul className="template-rows">
        {resource.data.map(form => <li key={form.id}>
          <button type="button" className="button-quiet" disabled={editing !== null}
            onClick={() => { setNotice(''); setEditing(form); }}>Edit {form.name}</button>
          {' '}{form.published ? 'Published' : 'Draft'}
        </li>)}
      </ul>}
      {editing === null
        ? <button type="button" className="button-quiet" onClick={() => { setNotice(''); setEditing('new'); }}>New request form</button>
        : <RequestFormEditor existing={editing === 'new' ? null : editing} path={path}
            onCancel={() => setEditing(null)}
            onSave={form => {
              resource.publishReceipt(current => [...(current ?? []).filter(row => row.id !== form.id), form]
                .sort((a, b) => a.name.localeCompare(b.name)));
              setNotice(form.published ? `${form.name} is published.` : `${form.name} saved as a draft.`);
              setEditing(null);
            }}
          />}
    </>}
  </section>;
}

function RequestFormEditor({ existing, path, onSave, onCancel }: {
  existing: RequestForm | null;
  path: string;
  onSave: (form: RequestForm) => void;
  onCancel: () => void;
}) {
  const fieldsId = useId();
  const [values, setValues] = useState<RequestFormInput>(() => {
    if (!existing) return blankForm;
    const { name, helpText, descriptionTemplate, fields, published } = existing;
    return { name, helpText, descriptionTemplate, fields, published };
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const changeField = (index: number, patch: Partial<RequestFormInput['fields'][number]>) =>
    setValues(current => ({
      ...current,
      fields: current.fields.map((field, position) => position === index ? { ...field, ...patch } : field),
    }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = requestFormInputSchema.safeParse(values);
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const form = await fetchJson(existing ? path + '/' + existing.id : path, requestFormSchema, {
        method: existing ? 'PUT' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(existing ? { ...parsed.data, expectedVersion: existing.version } : parsed.data),
      });
      onSave(form);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Request form could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return <form className="issue-template-form" aria-label="Edit request form" onSubmit={submit}>
    <fieldset disabled={saving}>
      <div className="field">
        <label htmlFor={fieldsId + '-name'}>Form name</label>
        <input id={fieldsId + '-name'} type="text" required maxLength={120} value={values.name}
          onChange={event => setValues({ ...values, name: event.target.value })} />
      </div>
      <div className="field">
        <label htmlFor={fieldsId + '-help'}>Form help text</label>
        <textarea id={fieldsId + '-help'} rows={2} maxLength={2000} value={values.helpText}
          onChange={event => setValues({ ...values, helpText: event.target.value })} />
      </div>
      <div className="field">
        <label htmlFor={fieldsId + '-template'}>Description template</label>
        <textarea id={fieldsId + '-template'} rows={4} maxLength={100000} value={values.descriptionTemplate}
          onChange={event => setValues({ ...values, descriptionTemplate: event.target.value })} />
      </div>
      <p className="field-hint">This prefills the intake description and supports Markdown.</p>
      {values.fields.map((field, index) => <fieldset className="template-subissue" key={index}>
        <legend>Field {index + 1}</legend>
        <label className="field">Field label
          <input type="text" required maxLength={100} value={field.label} onChange={event => changeField(index, { label: event.target.value })} />
        </label>
        <label className="field">Field help text
          <input type="text" maxLength={300} value={field.helpText} onChange={event => changeField(index, { helpText: event.target.value })} />
        </label>
        <label className="template-check"><input type="checkbox" checked={field.required}
          onChange={event => changeField(index, { required: event.target.checked })} /> Required field</label>
        <button type="button" className="button-quiet" aria-label={`Remove field ${index + 1}`}
          onClick={() => setValues({ ...values, fields: values.fields.filter((_, position) => position !== index) })}>Remove field</button>
      </fieldset>)}
      <div className="confirm-actions">
        <button type="button" className="button-quiet" disabled={values.fields.length >= maxRequestFields}
          onClick={() => setValues({ ...values, fields: [...values.fields, { label: '', helpText: '', required: false }] })}>Add field</button>
      </div>
      <label className="template-check"><input type="checkbox" checked={values.published}
        onChange={event => setValues({ ...values, published: event.target.checked })} /> Published</label>
      <div className="confirm-actions">
        <button type="submit" className="button-quiet">{saving ? 'Saving…' : 'Save request form'}</button>
        <button type="button" className="button-quiet" onClick={onCancel}>Cancel</button>
      </div>
    </fieldset>
    {error && <p role="alert" className="confirm-error">{error}</p>}
  </form>;
}
