import { useState, type FormEvent } from 'react';
import type { z } from 'zod';
import { fetchJson } from '../../../app/api-client';
import { ruleInput } from '../schema';
import { describeChanges, previewResult, priorityName, saved, type Choices, type SavedRule } from './data';

type Props = Choices & { path: string; rule?: SavedRule; onSave: () => void; onCancel: () => void };

export function RuleEditor({ path, rule, labels, destinations, onSave, onCancel }: Props) {
  const [preview, setPreview] = useState<z.infer<typeof previewResult> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const draft = {
      name: form.get('name'),
      labelId: form.get('label'),
      priority: form.get('priority'),
      destinationId: form.get('destination') === 'none' ? null : form.get('destination'),
      monthlyBudget: Number(form.get('budget')),
      enabled: form.has('enabled'),
    };
    setBusy(true);
    setError('');
    const headers = { 'content-type': 'application/json' };
    try {
      if (preview) {
        await fetchJson(rule ? path + '/' + rule.id : path, saved, {
          method: rule ? 'PATCH' : 'POST',
          headers,
          body: JSON.stringify({ ...draft, expectedVersion: rule?.version ?? 0 }),
        });
        onSave();
      } else {
        setPreview(
          await fetchJson(path + '/dry-run', previewResult, {
            method: 'POST',
            headers,
            body: JSON.stringify(draft),
          }),
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The rule request failed.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      aria-label="Workflow rule"
      onSubmit={submit}
      onChange={() => {
        setPreview(null);
        setError('');
      }}
    >
      <fieldset className="workflow-rule-fields" disabled={busy}>
        <legend>{rule ? 'Edit rule' : 'New rule'}</legend>
        <label className="field">
          Rule name
          <input type="text" name="name" required maxLength={120} defaultValue={rule?.name} />
        </label>
        <label className="field">
          When this label is added
          <select name="label" required defaultValue={rule?.label_id ?? ''}>
            <option value="">Choose a label</option>
            {labels.map((label) => (
              <option key={label.id} value={label.id}>
                {label.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Set priority to
          <select name="priority" defaultValue={rule?.priority ?? 'urgent'}>
            {ruleInput.shape.priority.options.map((value) => (
              <option key={value} value={value}>
                {priorityName(value)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Notify Slack
          <select
            name="destination"
            required
            defaultValue={rule?.destinationUnavailable ? '' : (rule?.destination_id ?? 'none')}
          >
            {rule?.destinationUnavailable && (
              <option value="">Choose a replacement for the unavailable destination</option>
            )}
            <option value="none">No notification</option>
            {destinations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Monthly run budget
          <input
            type="number"
            name="budget"
            min="1"
            max="10000"
            required
            defaultValue={rule?.monthly_budget ?? 100}
          />
        </label>
        <label>
          <input type="checkbox" name="enabled" defaultChecked={rule ? Boolean(rule.enabled) : true} /> Enable rule
        </label>
        {preview && (
          <section aria-label="Preview results">
            <h3>Preview results</h3>
            <p>Preview only. Showing matches among the 100 most recent issues.</p>
            {preview.matches.length ? (
              <ul>
                {preview.matches.map((issue) => (
                  <li key={issue.id}>
                    {issue.identifier} · {issue.title} · {describeChanges(issue.changes)}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No matching issues.</p>
            )}
          </section>
        )}
        <div className="confirm-actions">
          <button className="button-ink" type="submit">
            {preview ? 'Save rule' : 'Preview rule'}
          </button>
          <button className="button-quiet" type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
