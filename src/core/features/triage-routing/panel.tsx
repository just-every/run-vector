import { useId, useState, type FormEvent } from 'react';
import { ApiError, fetchJson, useApiResource } from '../../app/api-client';
import { useHydrated } from '../../app/initial-resources';
import { Skeleton } from '../settings/ui/shell/section-page';
import { routingPriorities, routingRuleLimit, routingUpdate, routingView, type RoutingRule, type RoutingView } from './schema';
import './routing.css';

type RuleList = Pick<RoutingView, 'version' | 'rules'>;

export function TriageRoutingRules({ teamId }: { teamId?: string }) {
  const path = '/api/settings/triage-routing/' + (teamId ?? 'workspace');
  const resource = useApiResource(path, routingView);
  return <section className="team-block" aria-label="Triage routing">
    <h2 className="group-heading">Triage routing</h2>
    <p className="field-hint">{teamId
      ? 'The first available match routes new reports within this team after workspace rules are checked.'
      : 'The first available match routes new reports between public teams. Private teams manage their own rules.'}</p>
    {resource.error && <p role="alert">{resource.error.message}{' '}
      <button type="button" className="field-retry" onClick={resource.reload}>Retry</button>
    </p>}
    {resource.data
      ? <RuleEditor key={path} path={path} data={resource.data} reload={resource.reload}
        publish={receipt => resource.publishReceipt(current => ({ ...current!, ...receipt }))} />
      : resource.loading && <Skeleton />}
  </section>;
}

function RuleEditor({ path, data, reload, publish }: {
  path: string; data: RoutingView; reload: () => void; publish: (receipt: RuleList) => void;
}) {
  const hydrated = useHydrated();
  const sourceList = useId();
  const [draft, setDraft] = useState<RuleList | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const { rules, version } = draft ?? data;

  function edit(next: RoutingRule[]) {
    setDraft({ version, rules: next });
    setSaved(false);
  }
  function move(index: number, offset: number) {
    const reordered = [...rules];
    [reordered[index], reordered[index + offset]] = [reordered[index + offset]!, reordered[index]!];
    edit(reordered);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || pending) return;
    setError(null);
    setPending(true);
    try {
      const receipt = await fetchJson(path, routingUpdate, {
        method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(draft),
      });
      publish(receipt);
      setDraft(null);
      setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error('Routing rules could not be saved.'));
    } finally {
      setPending(false);
    }
  }

  return <form aria-label="Triage routing rules" onSubmit={save}>
    <datalist id={sourceList}>
      {data.sources.map(source => <option key={source.id} value={source.id}>{source.name} · {source.team}</option>)}
    </datalist>
    <fieldset className="routing-editor" disabled={pending || !hydrated}>
      {!rules.length && <p className="field-hint">No routing rules yet.</p>}
      {rules.map((rule, index) => <fieldset className="routing-rule" key={rule.id}>
        <legend>{rule.name.trim() || 'New rule'}</legend>
        <RuleFields rule={rule} data={data} sourceList={sourceList} change={patch =>
          edit(rules.map(item => item.id === rule.id ? { ...item, ...patch } : item))} />
        <div className="confirm-actions">
          <button type="button" className="button-quiet" disabled={index === 0} onClick={() => move(index, -1)}>Move up</button>
          <button type="button" className="button-quiet" disabled={index === rules.length - 1} onClick={() => move(index, 1)}>Move down</button>
          <button type="button" className="button-text" onClick={() => edit(rules.filter(item => item.id !== rule.id))}>Remove rule</button>
        </div>
      </fieldset>)}
      <div className="confirm-actions">
        <button type="button" className="button-quiet" disabled={rules.length >= routingRuleLimit || !data.teams.length}
          onClick={() => edit([...rules, {
            id: crypto.randomUUID(), name: '', match: 'source', value: '', teamId: data.teams.length === 1 ? data.teams[0]!.id : '',
            assigneeId: null, priority: 'none',
          }])}>Add rule</button>
        {draft && <button type="submit" className="button-quiet">Save routing rules</button>}
      </div>
    </fieldset>
    {saved && <p role="status" className="field-hint">Routing rules saved.</p>}
    {error && <p role="alert" className="field-failure">{error.message}
      {error instanceof ApiError && error.status === 409 &&
        <button type="button" className="field-retry" onClick={() => { setDraft(null); setError(null); reload(); }}>
          Discard draft and reload
        </button>}
    </p>}
  </form>;
}

function RuleFields({ rule, data, sourceList, change }: {
  rule: RoutingRule; data: RoutingView; sourceList: string; change: (patch: Partial<RoutingRule>) => void;
}) {
  return <>
    <label className="field">Rule name
      <input type="text" required maxLength={120} value={rule.name} onChange={event => change({ name: event.target.value })} />
    </label>
    <label className="field">Match reports by
      <select value={rule.match} onChange={event => change({ match: event.target.value === 'source' ? 'source' : 'text', value: '' })}>
        <option value="source">Source ID</option><option value="text">Text contains</option>
      </select>
    </label>
    <label className="field">{rule.match === 'source' ? 'Source ID' : 'Text in title, description or summary'}
      <input type="text" required maxLength={rule.match === 'source' ? 100 : 200}
        list={rule.match === 'source' ? sourceList : undefined}
        pattern={rule.match === 'source' ? '[A-Za-z0-9][A-Za-z0-9._\\-]*' : undefined}
        value={rule.value} onChange={event => change({ value: event.target.value })} />
    </label>
    <label className="field">Destination team
      <select required value={rule.teamId} onChange={event => change({ teamId: event.target.value })}>
        <option value="">Choose a team</option>
        {rule.teamId && !data.teams.some(team => team.id === rule.teamId) && <option value={rule.teamId}>Unavailable team</option>}
        {data.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
      </select>
    </label>
    <label className="field">Assignee
      <select value={rule.assigneeId ?? ''} onChange={event => change({ assigneeId: event.target.value || null })}>
        <option value="">Unassigned</option>
        {rule.assigneeId && !data.assignees.some(person => person.id === rule.assigneeId) && <option value={rule.assigneeId}>Unavailable assignee</option>}
        {data.assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select>
    </label>
    <label className="field">Priority
      <select value={rule.priority} onChange={event => change({ priority: event.target.value as RoutingRule['priority'] })}>
        {routingPriorities.map(priority => <option key={priority} value={priority}>
          {priority === 'none' ? 'No priority' : priority[0]!.toUpperCase() + priority.slice(1)}
        </option>)}
      </select>
    </label>
  </>;
}
