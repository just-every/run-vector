import { useState } from 'react';
import { useViewerTime } from '../../../app/viewer-time';
import { useApiResource } from '../../../app/api-client';
import { describeChanges, priorityName, runLog, settings, type SavedRule } from './data';
import { RuleEditor } from './rule-editor';
import './workflow-rules.css';

function Runs({ path }: { path: string }) {
  const { formatInstant } = useViewerTime();
  const { data, error, reload } = useApiResource(path, runLog, 5000);
  return (
    <section aria-label="Run log">
      <h4>Run log</h4>
      {error ? (
        <p role="alert">
          {error.message}{' '}
          <button type="button" onClick={reload}>
            Retry
          </button>
        </p>
      ) : !data ? (
        <p role="status">Loading runs…</p>
      ) : !data.runs.length ? (
        <p>No runs yet.</p>
      ) : (
        <ol>
          {data.runs.map((run) => (
            <li key={run.id}>
              <strong>
                {run.identifier} · {run.title}
              </strong>
              <p>
                <time dateTime={run.created_at}>{formatInstant(run.created_at)}</time> ·{' '}
                {run.state.replaceAll('_', ' ')}
                {run.reason && ' · ' + run.reason.replaceAll('_', ' ')}
              </p>
              {run.state !== 'pending' && <p>{describeChanges(run.changes)}</p>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function WorkflowRules({ teamId }: { teamId?: string }) {
  const path = teamId ? `/api/settings/teams/${teamId}/automation-rules` : '/api/settings/automation-rules';
  const { data, error, reload } = useApiResource(path, settings);
  const [editor, setEditor] = useState<SavedRule | 'new' | null>(null);
  const [logId, setLogId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  function edit(rule: SavedRule | 'new') {
    setEditor(rule);
    setMessage('');
  }
  return (
    <section className="team-block workflow-rules" aria-label="Workflow rules">
      <h2 className="group-heading">Workflow rules</h2>
      <p className="field-hint">
        Set an issue’s priority when a label is added in {teamId ? 'this team' : 'this workspace'}.
      </p>
      {error ? (
        <p role="alert">
          {error.message}{' '}
          <button type="button" onClick={reload}>
            Retry
          </button>
        </p>
      ) : !data ? (
        <p role="status">Loading rules…</p>
      ) : (
        <>
          {data.rules.map((rule) => (
            <article key={rule.id} aria-label={rule.name}>
              <h3>{rule.name}</h3>
              <p>
                {data.labels.find((l) => l.id === rule.label_id)?.name ?? 'Unavailable label'} →{' '}
                {priorityName(rule.priority)}
                {rule.destinationUnavailable
                  ? ' · Slack destination unavailable'
                  : rule.destination_id &&
                    ' · ' + data.destinations.find((d) => d.id === rule.destination_id)?.name}
              </p>
              <p>
                {rule.failure
                  ? 'Paused · ' + rule.failure.replaceAll('_', ' ')
                  : rule.restoreHeld
                    ? 'Held after restore'
                    : rule.enabled
                      ? 'Enabled'
                      : 'Disabled'}
                {' · '}
                {rule.used === null
                  ? `Budget of ${rule.monthly_budget} runs per month`
                  : `${rule.used} of ${rule.monthly_budget} runs this month`}
              </p>
              <div className="confirm-actions">
                <button
                  type="button"
                  className="button-quiet"
                  aria-expanded={logId === rule.id}
                  onClick={() => setLogId(logId === rule.id ? null : rule.id)}
                >
                  Run log
                </button>
                {!editor && (
                  <button type="button" className="button-text" onClick={() => edit(rule)}>
                    Edit rule
                  </button>
                )}
              </div>
              {logId === rule.id && <Runs path={path + '/' + rule.id + '/runs'} />}
            </article>
          ))}
          {editor ? (
            <RuleEditor
              rule={editor === 'new' ? undefined : editor}
              path={path}
              labels={data.labels}
              destinations={data.destinations}
              onCancel={() => {
                setEditor(null);
                reload();
              }}
              onSave={() => {
                setEditor(null);
                setMessage('Rule saved.');
                reload();
              }}
            />
          ) : data.labels.length ? (
            <div>
              <button type="button" className="button-quiet" onClick={() => edit('new')}>
                New rule
              </button>
            </div>
          ) : (
            <p>Add a label in Settings → Labels to create a rule.</p>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
