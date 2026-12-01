import { useState, type ReactNode } from 'react';
import { fetchJson, useApiResource } from '../../app/api-client';
import { workspaceOptionsSchema } from '../../shared/workspace-options';
import { templateListSchema } from '../issue-templates/schema';
import { seriesList, seriesRecord, type SeriesInput, type SeriesRecord } from './schema';

const weekdays = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const ordinals = { 1:'First', 2:'Second', 3:'Third', 4:'Fourth', '-1':'Last' };
const cadences = {
  daily: {kind:'daily'},
  weekdays: {kind:'weekdays'},
  weekly: {kind:'weekly',weekday:1,interval:1},
  monthly_date: {kind:'monthly_date',day:1},
  monthly_weekday: {kind:'monthly_weekday',weekday:1,ordinal:1},
} as const satisfies Record<SeriesInput['cadence']['kind'], SeriesInput['cadence']>;
const cadenceNames = {
  daily:'Daily', weekdays:'Weekdays', weekly:'Weekly', monthly_date:'Monthly on a date', monthly_weekday:'Monthly on a weekday',
};
const blank = (): SeriesInput => ({
  name:'',templateId:'',time:'09:00',cadence:cadences.weekly,
  projectId:null, assigneeOperatorId:null, dueOffsetDays:null, skipWhileOpen:true,
});
const outcomes = {
  created:'Issue created', skipped_open:'Skipped while the previous issue was open', blocked:'Blocked by an unavailable template, option, or permission',
};
const send = (method: string, data: unknown) => ({
  method, headers:{'Content-Type':'application/json'}, body:JSON.stringify(data),
});

function Field({ label, children }: {label:string; children:ReactNode}) {
  return <label className="field"><span className="field-head">{label}</span>{children}</label>;
}

function ScheduleFields({ value, change }: { value:SeriesInput['cadence']; change:(cadence:SeriesInput['cadence'])=>void }) {
  return <>
    <Field label="Repeats"><select value={value.kind} onChange={e=>change(cadences[e.target.value as keyof typeof cadences])}>
      {Object.entries(cadenceNames).map(([kind,name])=><option value={kind} key={kind}>{name}</option>)}
    </select></Field>
    {(value.kind==='weekly'||value.kind==='monthly_weekday')&&<Field label="Day of week">
      <select value={value.weekday} onChange={e=>change({...value,weekday:Number(e.target.value)})}>
        {weekdays.map((day,index)=><option key={day} value={index}>{day}</option>)}
      </select>
    </Field>}
    {value.kind==='weekly'&&<Field label="Repeat every (weeks)">
      <input type="number" min={1} max={52} required value={value.interval || ''}
        onChange={e=>change({...value,interval:Number(e.target.value)})}/>
    </Field>}
    {value.kind==='monthly_date'&&<Field label="Day of month">
      <input type="number" min={1} max={31} required value={value.day || ''}
        onChange={e=>change({...value,day:Number(e.target.value)})}/>
    </Field>}
    {value.kind==='monthly_weekday'&&<Field label="Week of month">
      <select value={value.ordinal} onChange={e=>change({...value,ordinal:Number(e.target.value) as typeof value.ordinal})}>
        {[1,2,3,4,-1].map(ordinal=><option value={ordinal} key={ordinal}>{ordinals[ordinal as keyof typeof ordinals]}</option>)}
      </select>
    </Field>}
  </>;
}

function describe({cadence,time}:SeriesInput) {
  const label = cadenceNames[cadence.kind];
  switch (cadence.kind) {
    case 'weekly': return `${cadence.interval===1?'Weekly':'Every '+cadence.interval+' weeks'} on ${weekdays[cadence.weekday]} at ${time}`;
    case 'monthly_date': return `Monthly on day ${cadence.day} at ${time}`;
    case 'monthly_weekday': return `Monthly on the ${ordinals[cadence.ordinal].toLowerCase()} ${weekdays[cadence.weekday]} at ${time}`;
    default: return `${label} at ${time}`;
  }
}

export function RecurringIssueSettings({teamId, archived}: {teamId:string; archived:boolean}) {
  const url = '/api/settings/teams/'+teamId+'/recurring-issues';
  const list = useApiResource(url,seriesList);
  const templates = useApiResource('/api/issue-templates',templateListSchema,undefined,{abortPendingOnDispose:false});
  const options = useApiResource('/api/options',workspaceOptionsSchema);
  const [draft,setDraft] = useState<SeriesInput|null>(null);
  const [editing,setEditing] = useState<SeriesRecord|null>(null);
  const [chooseProject,setChooseProject] = useState(false);
  const [overrides,setOverrides] = useState({assignee:false,project:false});
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [confirmEnd,setConfirmEnd] = useState<string|null>(null);
  const available = templates.data?.templates.filter(template=>!template.teamId||template.teamId===teamId) ?? [];
  const reset = () => {setDraft(null);setEditing(null);setChooseProject(false);setOverrides({assignee:false,project:false});};
  async function change(url: string, method: string, input: unknown, message: string, close = false) {
    setBusy(true);setError('');setNotice('');
    try {
      await fetchJson(url,seriesRecord,send(method,input));
      if (close) reset();
      setConfirmEnd(null);
      setNotice(message);
      list.reload();
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Recurring issue change failed.');
    } finally {setBusy(false);}
  }
  const failure = error || list.error?.message || templates.error?.message || options.error?.message;
  return <section className="team-block recurring-issues" aria-labelledby="recurring-issues-heading">
    <h2 className="group-heading" id="recurring-issues-heading">Recurring issues</h2>
    {list.data&&<p className="field-hint">Workspace timezone · {list.data.timezone}</p>}
    {failure&&<p className="confirm-error" role="alert">{failure}</p>}
    {notice&&<p className="field-hint" role="status">{notice}</p>}
    <ul className="template-rows">{list.data?.series.map(item=><li key={item.id}>
      <span className="row-main"><span className="row-name">{item.name}</span>
        <span className="row-meta">{describe(item)} · {item.restoreHeld?'Paused after restore':{active:'Active',paused:'Paused',ended:'Ended'}[item.state]}</span>
        {item.lastOutcome&&<span className="row-meta">{item.lastSlot} · {outcomes[item.lastOutcome]}</span>}
        {item.failedSlot&&<span className="row-meta">{item.failedSlot} · Issue creation failed</span>}
      </span>
      {item.state!=='ended'&&<div className="confirm-actions">
        {!archived&&<button type="button" className="button-text" disabled={busy} onClick={()=>{
          const {id,version,state,restoreHeld,lastSlot,lastOutcome,failedSlot,projectUnavailable,...input}=item;
          setChooseProject(projectUnavailable);
          setEditing(item);setDraft(input);setNotice('');setError('');setConfirmEnd(null);
        }}>Edit {item.name}</button>}
        {item.state==='active'&&!item.restoreHeld
          ? <button type="button" className="button-text" disabled={busy||!!draft} onClick={()=>void change(url+'/'+item.id,'PATCH',{action:'pause',expectedVersion:item.version},'Series paused.')}>Pause {item.name}</button>
          : !archived&&<button type="button" className="button-text" disabled={busy||!!draft} onClick={()=>void change(url+'/'+item.id,'PATCH',{action:'resume',expectedVersion:item.version},'Series resumed.')}>Resume {item.name}</button>}
        {confirmEnd===item.id
          ? <><button type="button" className="button-danger" disabled={busy} onClick={()=>void change(url+'/'+item.id,'PATCH',{action:'end',expectedVersion:item.version},'Series ended.')}>Confirm end</button>
            <button type="button" className="button-text" disabled={busy} onClick={()=>setConfirmEnd(null)}>Keep series</button></>
          : <button type="button" className="button-text" disabled={busy||!!draft} onClick={()=>setConfirmEnd(item.id)}>End {item.name}</button>}
      </div>}
    </li>)}</ul>
    {!archived&&!draft&&templates.data&&list.data&&(available.length
      ? <div className="confirm-actions"><button type="button" className="button-quiet" onClick={()=>{setDraft(blank());setNotice('');setError('');setConfirmEnd(null);}}>New recurring issue</button></div>
      : <p className="field-hint">Create an issue template to schedule a recurring issue.</p>)}
    {draft&&options.data&&<form className="issue-template-form" aria-label="Recurring issue schedule" onSubmit={e=>{
      e.preventDefault();
      void change(editing?url+'/'+editing.id:url,editing?'PUT':'POST',
        editing?{...draft,expectedVersion:editing.version}:draft,'Schedule saved.',true);
    }}>
      <fieldset disabled={busy}><legend className="visually-hidden">{editing?'Edit recurring issue':'New recurring issue'}</legend>
        <div className="template-properties">
          <Field label="Series name"><input maxLength={120} required value={draft.name} onChange={e=>setDraft({...draft,name:e.target.value})}/></Field>
          <Field label="Issue template"><select required value={draft.templateId} onChange={e=>{
            const template=available.find(item=>item.id===e.target.value);
            setDraft({...draft,templateId:e.target.value,
              projectId:editing||overrides.project ? draft.projectId : template?.defaults.projectId??null,
              assigneeOperatorId:editing||overrides.assignee ? draft.assigneeOperatorId : template?.defaults.assigneeOperatorId??null,
            });
          }}>
            <option value="">Choose a template</option>
            {draft.templateId&&!available.some(t=>t.id===draft.templateId)&&<option value={draft.templateId} disabled>Template unavailable</option>}
            {available.map(template=><option value={template.id} key={template.id}>{template.name}</option>)}
          </select></Field>
          <ScheduleFields value={draft.cadence} change={cadence=>setDraft({...draft,cadence})}/>
          <Field label="Local time"><input type="time" required value={draft.time} onChange={e=>setDraft({...draft,time:e.target.value})}/></Field>
          <Field label="Assignee"><select value={draft.assigneeOperatorId??''} onChange={e=>{
            setOverrides({...overrides,assignee:true});
            setDraft({...draft,assigneeOperatorId:e.target.value||null});
          }}>
            <option value="">Unassigned</option>
            {draft.assigneeOperatorId&&!options.data.operators.some(item=>item.id===draft.assigneeOperatorId)&&<option value={draft.assigneeOperatorId}>Assignee unavailable</option>}
            {options.data.operators.map(item=><option value={item.id} key={item.id}>{item.name}</option>)}
          </select></Field>
          <Field label="Project"><select required value={chooseProject?'':draft.projectId??'none'} onChange={e=>{
            setChooseProject(false);
            setOverrides({...overrides,project:true});
            setDraft({...draft,projectId:e.target.value==='none'?null:e.target.value});
          }}>
            {chooseProject&&<option value="" disabled>Previously selected project is unavailable</option>}
            <option value="none">No project</option>
            {draft.projectId&&!options.data.projects.some(item=>item.id===draft.projectId)&&<option value={draft.projectId}>Project unavailable</option>}
            {options.data.projects.map(item=><option value={item.id} key={item.id}>{item.name}</option>)}
          </select></Field>
          <Field label="Due in (days)"><input type="number" min={0} max={365} value={draft.dueOffsetDays??''}
            onChange={e=>setDraft({...draft,dueOffsetDays:e.target.value===''?null:Number(e.target.value)})}/></Field>
        </div>
        <label className="template-check"><input type="checkbox" checked={draft.skipWhileOpen}
          onChange={e=>setDraft({...draft,skipWhileOpen:e.target.checked})}/>Skip while the previous issue is open</label>
        <div className="confirm-actions">
          <button type="submit" className="button-ink">Save schedule</button>
          <button type="button" className="button-text" onClick={reset}>Cancel</button>
        </div>
      </fieldset>
    </form>}
  </section>;
}
