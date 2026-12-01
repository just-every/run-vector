import { useEffect, useId, useRef, useState } from 'react';
import { expressionDepth, expressionLimit, formatFilterExpression, parseFilterExpression, priorities, recentDaysLimit, relativeDateExamples, weekdays, type FilterExpression, type Priority, type Weekday } from '../filter-expression';

const initial = (): FilterExpression => ({ kind: 'priority', value: 'high' });
const capitalize = (value: string) => value[0].toUpperCase() + value.slice(1);
function condition(kind: FilterExpression['kind']): FilterExpression {
  if (kind === 'priority') return initial();
  if (kind === 'blocked') return { kind };
  if (kind === 'due-before-next') return { kind, weekday: 'friday' };
  if (kind === 'updated-in-last') return { kind, days: 7 };
  if (kind === 'not') return { kind, child: { kind: 'blocked' } };
  return { kind, left: initial(), right: initial() };
}
function Condition({ value, onChange, path = '1', depth = 0 }: {
  value: FilterExpression; onChange: (value: FilterExpression) => void; path?: string; depth?: number;
}) {
  return <fieldset className="boolean-condition">
    <legend>Condition {path}</legend>
    <label>Match
      <select aria-label={`Condition ${path}`} value={value.kind} onChange={event => onChange(condition(event.target.value as FilterExpression['kind']))}>
        <option value="priority">Priority</option><option value="blocked">Blocked</option>
        <option value="due-before-next">Due before next weekday</option><option value="updated-in-last">Updated in the last days</option>
        {(depth < expressionDepth || ['and', 'or', 'not'].includes(value.kind)) && <>
          <option value="and">All (AND)</option><option value="or">Any (OR)</option><option value="not">Not (NOT)</option>
        </>}
      </select>
    </label>
    {value.kind === 'priority' && <label>Priority
      <select aria-label={`Priority ${path}`} value={value.value} onChange={event => onChange({ kind: 'priority', value: event.target.value as Priority })}>
        {priorities.map(priority => <option key={priority} value={priority}>{priority === 'none' ? 'No priority' : capitalize(priority)}</option>)}
      </select>
    </label>}
    {value.kind === 'due-before-next' && <label>Weekday
      <select aria-label={`Weekday ${path}`} value={value.weekday} onChange={event => onChange({ ...value, weekday: event.target.value as Weekday })}>
        {weekdays.map(day => <option key={day} value={day}>{capitalize(day)}</option>)}
      </select>
    </label>}
    {value.kind === 'updated-in-last' && <label>Days
      <input aria-label={`Days ${path}`} type="number" min={1} max={recentDaysLimit} value={value.days || ''} onChange={event => onChange({ ...value, days: Number(event.target.value) })}/>
    </label>}
    {value.kind === 'not' && <Condition value={value.child} depth={depth + 1} path={path + '.1'} onChange={child => onChange({ ...value, child })}/>}
    {(value.kind === 'and' || value.kind === 'or') && <>
      <Condition value={value.left} depth={depth + 1} path={path + '.1'} onChange={left => onChange({ ...value, left })}/>
      <Condition value={value.right} depth={depth + 1} path={path + '.2'} onChange={right => onChange({ ...value, right })}/>
    </>}
  </fieldset>;
}
export function BooleanFilters({ value, onChange }: { value: string; onChange: (expression: string) => void }) {
  const [draft, setDraft] = useState(value), [error, setError] = useState('');
  const [open, setOpen] = useState(!!value);
  const [tree, setTree] = useState(() => parseFilterExpression(value) ?? initial());
  const hints = useId(), help = useId(), errorId = useId();
  // URL navigation can acknowledge a local apply after the person has already
  // started their next menu draft. That acknowledgement must not reset it.
  const applied = useRef(value);
  useEffect(() => {
    if (value === applied.current) return;
    applied.current = value;
    if (value) setOpen(true);
    setDraft(value); setError(''); setTree(parseFilterExpression(value) ?? initial());
  }, [value]);
  function apply(source: string) {
    try {
      const parsed = parseFilterExpression(source);
      applied.current = source.trim();
      setDraft(source.trim());
      onChange(source.trim());
      if (parsed) setTree(parsed);
      setError('');
    } catch (cause) { setError((cause as Error).message); }
  }
  return <details className="boolean-filters" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Advanced filter</summary>
    <p id={help}>Combine priority, blocked and date conditions with AND, OR, NOT and parentheses. NOT applies first, then AND, then OR. Other filters still apply.</p>
    <form onSubmit={event => { event.preventDefault(); apply(draft); }}>
      <label>Filter expression
        <input value={draft} maxLength={expressionLimit} list={hints} aria-describedby={error ? `${help} ${errorId}` : help} aria-invalid={!!error} onChange={event => setDraft(event.target.value)} placeholder="(priority=high OR priority=urgent) AND NOT blocked"/>
      </label>
      <datalist id={hints}>{['priority=high', 'priority=urgent', 'blocked', 'NOT blocked', ...relativeDateExamples, '(priority=high OR priority=urgent) AND NOT blocked'].map(term => <option key={term} value={term}/>)}</datalist>
      <button type="submit">Apply expression</button>
      <button type="button" onClick={() => { applied.current = ''; setDraft(''); setTree(initial()); onChange(''); setError(''); }}>Clear expression</button>
    </form>
    <p>Dates use the workspace timezone. Next Friday means Friday of next week (weeks start Monday). The last 7 days includes today and the previous 6 days.</p>
    <details><summary>Build expression</summary>
      <Condition value={tree} onChange={setTree}/>
      <output aria-label="Menu expression">{formatFilterExpression(tree)}</output>
      <button type="button" onClick={() => { const source = formatFilterExpression(tree); setDraft(source); apply(source); }}>Apply menu filter</button>
    </details>
    {error && <p id={errorId} role="alert">{error}</p>}
  </details>;
}
