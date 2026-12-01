import {DocumentsSection} from '../../documents/ui/list';
import {InitiativeChannel} from './initiative-channel';
import {useState} from 'react';
import {Link,useNavigate} from '@tanstack/react-router';
import {fetchJson,useApiResource} from '../../../app/api-client';
import {administrationSchema} from '../../administration/schema';
import {SafeMarkdown} from '../../markdown/ui/markdown';
import {SubjectSubscribe} from '../../subscriptions/ui/subscriptions';
import {InitiativeChannelLine} from './initiative-channel-line';
import {initiativeList,initiativeDetail,initiativeNames,type Initiative} from '../schema';
import {projectLifecycles} from '../../projects/lifecycle';
import {activeHealthLabel,lifecycleLabel,projectProgressLabel} from '../../projects/ui/helpers';
import {projectUpdateStatusLabels} from '../../projects/update-schema';
import {useDateFormat} from '../../../shared/date-format';
import type {z} from 'zod';
import './initiatives.css';
type Detail=z.infer<typeof initiativeDetail>;
function InitiativeForm({existing,onSaved}:{existing?:Detail;onSaved:(value:Detail)=>void}){
 const options=useApiResource('/api/metadata',administrationSchema),all=useApiResource('/api/initiatives',initiativeList);
 const [name,setName]=useState(existing?.name??''),[owner,setOwner]=useState(existing?.ownerOperatorId??''),[parent,setParent]=useState(existing?.parentId??''),[date,setDate]=useState(existing?.targetDate??''),[description,setDescription]=useState(existing?.description??''),[status,setStatus]=useState<Initiative['status']>(existing?.status??'planned'),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function save(){setBusy(true);setError('');try{const value=await fetchJson('/api/initiatives'+(existing?'/'+existing.id:''),initiativeDetail,{method:existing?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,ownerOperatorId:owner||options.data?.viewer.id,parentId:parent||null,targetDate:date||null,description,status,...(existing?{expectedVersion:existing.version}:{})})});onSaved(value);}catch(e){setError(e instanceof Error?e.message:'The initiative could not be saved.');}finally{setBusy(false);}}
 return <form aria-label={existing?'Edit initiative':'Create initiative'} onSubmit={e=>{e.preventDefault();void save();}}><fieldset disabled={busy||!options.data||!all.data}><div className="initiative-fields"><label>Initiative name<input required maxLength={200} value={name} onChange={e=>setName(e.target.value)}/></label><label>Owner<select aria-label="Initiative owner" value={owner||options.data?.viewer.id||''} onChange={e=>setOwner(e.target.value)}>{options.data?.operators.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label><label>Parent initiative<select aria-label="Parent initiative" value={parent} onChange={e=>setParent(e.target.value)}><option value="">Top level</option>{all.data?.initiatives.filter(n=>n.id!==existing?.id).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}</select></label><label>Target date<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>Status<select aria-label="Initiative status" value={status} onChange={e=>setStatus(e.target.value as Initiative['status'])}>{Object.entries(initiativeNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label></div><label>Description<textarea maxLength={100000} value={description} onChange={e=>setDescription(e.target.value)}/></label><button type="submit">{existing?'Save initiative':'Create initiative'}</button></fieldset>{(error||options.error||all.error)&&<p role="alert">{error||options.error?.message||all.error?.message}</p>}</form>;
}
export function InitiativesPage(){
 const data=useApiResource('/api/initiatives',initiativeList),options=useApiResource('/api/metadata',administrationSchema),navigate=useNavigate();
 const writable=!!options.data && options.data.viewer.role!=='viewer';
 return <main className="initiative-page"><header><p className="stream-overline">Direction</p><h1>Initiatives</h1><p>Group projects across teams, with up to three levels of initiatives.</p></header>{writable && <section className="initiative-section" aria-label="Create initiative"><h2>Create initiative</h2><InitiativeForm onSaved={n=>void navigate({to:'/app/initiatives/$initiativeId',params:{initiativeId:n.id}})}/></section>}<section className="initiative-section" aria-label="Initiative list"><h2>All initiatives</h2>{data.loading&&!data.data&&<p role="status">Loading initiatives…</p>}{data.error&&<p role="alert">{data.error.message}</p>}<ul className="initiative-list">{data.data?.initiatives.map(n=><li key={n.id}><Link to="/app/initiatives/$initiativeId" params={{initiativeId:n.id}}>{n.name}</Link><span>{initiativeNames[n.status]} · {n.ownerName}{n.parentId?' · under '+(data.data?.initiatives.find(p=>p.id===n.parentId)?.name??'parent initiative'):''}</span></li>)}</ul>{data.data?.initiatives.length===0&&<p>No initiatives yet.</p>}</section></main>;
}
function ProjectEditor({initiative,onSaved}:{initiative:Detail;onSaved:(value:Detail)=>void}){
 const options=useApiResource('/api/metadata',administrationSchema),[ids,setIds]=useState(initiative.nodes.find(n=>n.id===initiative.id)?.projects.map(p=>p.id)??[]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 async function save(){setBusy(true);setError('');try{onSaved(await fetchJson('/api/initiatives/'+initiative.id+'/projects',initiativeDetail,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedVersion:initiative.version,projectIds:ids})}));}catch(e){setError(e instanceof Error?e.message:'The projects could not be saved.');}finally{setBusy(false);}}
 return <details className="initiative-section"><summary>Choose projects</summary><form onSubmit={e=>{e.preventDefault();void save();}}><fieldset disabled={busy||!options.data}><legend>Projects directly in this initiative</legend>{options.data?.projects.map(p=><label className="initiative-checkbox" key={p.id}><input type="checkbox" checked={ids.includes(p.id)} onChange={e=>setIds(current=>e.target.checked?[...current,p.id]:current.filter(id=>id!==p.id))}/>{p.name}</label>)}<button type="submit">Save initiative projects</button></fieldset>{(error||options.error)&&<p role="alert">{error||options.error?.message}</p>}</form></details>;
}
function InitiativeProject({project}:{project:Detail['nodes'][number]['projects'][number]}){
 const {date,dateTime}=useDateFormat(),health=activeHealthLabel(project.health);
 return <li className="initiative-project">
  <a href={'/app/projects/'+project.id}>{project.name}</a>
  <p>{lifecycleLabel(project.lifecycle)}{project.teams.length?' · '+project.teams.join(', '):''} · Visible issues: {project.issueCount}</p>
  <dl className="initiative-project-facts">
   <div><dt>Latest update</dt><dd>{project.latestUpdate
    ? <>{projectUpdateStatusLabels[project.latestUpdate.status]} · <time dateTime={project.latestUpdate.createdAt}>{dateTime(project.latestUpdate.createdAt)}</time></>
    : 'No update'}</dd></div>
   {health&&<div><dt>Computed health</dt><dd>{health}</dd></div>}
   <div><dt>Progress</dt><dd>{projectProgressLabel(project)}</dd></div>
   <div><dt>Target date</dt><dd>{project.targetDate?<time dateTime={project.targetDate}>{date(project.targetDate)}</time>:'Not scheduled'}</dd></div>
   {project.slipDays!==null&&<div><dt>Target slip</dt><dd>{project.slipDays===0?'No slip':project.slipDays+' '+(project.slipDays===1?'day':'days')}</dd></div>}
  </dl>
 </li>;
}
function InitiativeHierarchy({initiative}:{initiative:Detail}){
 return <section className="initiative-section" aria-label="Nested initiative projects">
  <h2>Initiative hierarchy</h2>
  <dl className="initiative-project-facts" aria-label="Project lifecycle totals">
   {projectLifecycles.map(lifecycle=><div key={lifecycle}><dt>{lifecycleLabel(lifecycle)}</dt><dd>{initiative.lifecycleTotals[lifecycle]??0}</dd></div>)}
  </dl>
  {initiative.nodes.map(n=><section key={n.id} className="initiative-node" data-depth={n.depth} aria-label={'Initiative '+n.name}>
   <h3><Link to="/app/initiatives/$initiativeId" params={{initiativeId:n.id}}>{n.name}</Link></h3>
   <p>Level {n.depth} · {initiativeNames[n.status]} · {n.ownerName}</p>
   {n.projects.length?<ul className="initiative-list">{n.projects.map(project=><InitiativeProject key={project.id} project={project}/>)}</ul>:<p>No direct projects.</p>}
  </section>)}
 </section>;
}
export function InitiativePage({id}:{id:string}){
 const data=useApiResource('/api/initiatives/'+id,initiativeDetail),options=useApiResource('/api/metadata',administrationSchema),node=data.data;
 const [channelRevision,setChannelRevision]=useState(0);
 const writable=!!options.data && options.data.viewer.role!=='viewer';
 const saved=(value:Detail)=>{data.publishReceipt(()=>value);data.refreshAfterMutation();};
 if(!node)return <main className="initiative-page">{data.error?<p role="alert">{data.error.message}</p>:<p role="status">Loading initiative…</p>}</main>;
 return <main className="initiative-page"><header><Link to="/app/initiatives">← Initiatives</Link><h1>{node.name}</h1><p>{initiativeNames[node.status]} · Owner: {node.ownerName} · Target: {node.targetDate??'Not scheduled'}</p>{(options.data?.viewer.role==='owner'||options.data?.viewer.role==='admin')&&<InitiativeChannelLine id={id} revision={channelRevision}/>}<SubjectSubscribe subjectType="initiative" subjectId={id}/><p><Link to="/app/settings/notifications">Choose weekly leadership digest channels in Settings</Link></p><SafeMarkdown>{node.description||'No description recorded.'}</SafeMarkdown></header>{data.error&&<p role="alert">{data.error.message}</p>}{writable && <details className="initiative-section"><summary>Edit initiative</summary><InitiativeForm key={node.version} existing={node} onSaved={saved}/></details>}{writable && <ProjectEditor key={'projects:'+node.version} initiative={node} onSaved={saved}/>}{writable && <InitiativeChannel initiativeId={id} onChanged={()=>setChannelRevision(value=>value+1)}/>}<DocumentsSection parentKind="initiative" parentId={id}/><InitiativeHierarchy initiative={node}/></main>;
}
