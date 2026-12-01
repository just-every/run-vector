import { useState, type FormEvent } from 'react';
import { fetchJson } from '../../../app/api-client';
import { useHydrated } from '../../../app/initial-resources';
import { useDateFormat } from '../../../shared/date-format';
import { SafeMarkdown } from '../../markdown/ui/markdown';
import { projectUpdateReceipt, projectUpdateStatusLabels, type ProjectUpdate } from '../update-schema';

export function ProjectUpdates({project, onPosted}: {
  project: {id:string; latestProjectUpdate:ProjectUpdate|null; canPostProjectUpdate:boolean};
  onPosted: ()=>void;
}) {
  const {dateTime} = useDateFormat();
  const hydrated = useHydrated();
  const [requestId, setRequestId] = useState<string|null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const latest = project.latestProjectUpdate;

  async function post(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const id = requestId ?? crypto.randomUUID();
    setRequestId(id);
    setPending(true);
    setError('');
    try {
      await fetchJson('/api/projects/'+project.id+'/updates', projectUpdateReceipt, {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({requestId:id,status:data.get('status'),body:data.get('body')}),
      });
      form.reset();
      setRequestId(null);
      onPosted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The update could not be posted.');
    } finally {
      setPending(false);
    }
  }

  if (!latest && !project.canPostProjectUpdate) return null;
  return <section className="project-detail__section" aria-label="Project updates">
    <h2>Project updates</h2>
    <article aria-label="Latest project update">
      {latest ? <>
        <p><strong>{projectUpdateStatusLabels[latest.status]}</strong> · <time dateTime={latest.createdAt}>{dateTime(latest.createdAt)}</time>{latest.author && ' · '+latest.author}</p>
        <SafeMarkdown key={latest.id}>{latest.body}</SafeMarkdown>
      </> : <p>No updates posted.</p>}
    </article>
    {project.canPostProjectUpdate && <details>
      <summary>Post an update</summary>
      <form aria-label="Post project update" onSubmit={post} onChange={()=>setRequestId(null)}>
        <fieldset disabled={pending || !hydrated}>
          <label>Update status <select name="status" aria-label="Update status">
            {Object.entries(projectUpdateStatusLabels).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Update <textarea name="body" aria-label="Update" rows={4} maxLength={10000} required /></label>
          <button type="submit">Post update</button>
        </fieldset>
        {error && <p role="alert">{error}</p>}
      </form>
    </details>}
  </section>;
}
