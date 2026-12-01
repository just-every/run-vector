import { useState, type FormEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { fetchJson, useApiResource } from '../../../app/api-client';
import { useHydrated } from '../../../app/initial-resources';
import { useDateFormat } from '../../../shared/date-format';
import { decide } from '../../roles/policy';
import type { Role } from '../../roles/matrix';
import { deletedProjectsSchema } from '../schema';
import { changeDeletedProject, deletedProjectsPath } from './actions';

export function RecentlyDeletedProjects({role, onChanged}: {role: Role; onChanged: () => void}) {
  const [open, setOpen] = useState(false);
  return <details className="administration-panel project-detail__section" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Recently deleted</summary>
    {open && <DeletedProjectList role={role} onChanged={onChanged} />}
  </details>;
}

function DeletedProjectList({role, onChanged}: {role: Role; onChanged: () => void}) {
  const navigate = useNavigate();
  const hydrated = useHydrated();
  const { dateTime } = useDateFormat();
  const deleted = useApiResource(deletedProjectsPath, deletedProjectsSchema);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const authority = { role, memberInvites: false, teams: new Map() };
  const canPurge = decide(authority, { row: 'projects.purge' }) === 'allow';
  const canSetRetention = decide(authority, { row: 'projects.retention' }) === 'allow';

  async function change(action: 'restore' | 'purge', id: string, deletionId: string) {
    setPending(true);
    setError('');
    try {
      const { projectId } = await changeDeletedProject(action, id, deletionId);
      setConfirming(null);
      deleted.reload();
      onChanged();
      if (action === 'restore') await navigate({ to: '/app/projects/$projectId', params: { projectId } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The change could not be saved.');
      deleted.reload();
    } finally { setPending(false); }
  }

  async function saveRetention(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const days = Number(new FormData(event.currentTarget).get('days'));
    setPending(true);
    setError('');
    try {
      const receipt = await fetchJson(`${deletedProjectsPath}/retention`, deletedProjectsSchema, {
        method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ days }),
      });
      deleted.publishReceipt(() => receipt);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The retention period could not be saved.');
    } finally { setPending(false); }
  }

  if (deleted.error) return <p role="alert">{deleted.error.message} <button type="button" onClick={deleted.reload}>Retry</button></p>;
  if (!deleted.data) return <p role="status">Loading deleted projects…</p>;
  return <>
    {canSetRetention && <form onSubmit={saveRetention}>
      <fieldset disabled={pending || !hydrated}>
        <label>Retention for new deletions (days)
          <input key={deleted.data.days} name="days" type="number" min={7} max={90} required defaultValue={deleted.data.days} />
        </label>
        <button type="submit">Save retention</button>
      </fieldset>
    </form>}
    {error && <p role="alert">{error}</p>}
    {!deleted.data.projects.length && <p>No recently deleted projects.</p>}
    <ul className="project-fact-list">
      {deleted.data.projects.map(project => <li key={project.deletionId}>
        <strong>{project.name}</strong>
        <span>Deleted by {project.deletedBy ?? 'Removed operator'} · <time dateTime={project.deletedAt}>{dateTime(project.deletedAt)}</time></span>
        <span>Recovery ends <time dateTime={project.purgeAt}>{dateTime(project.purgeAt)}</time></span>
        <div className="admin-actions">
          <button type="button" disabled={pending || !hydrated} onClick={() => void change('restore', project.id, project.deletionId)}>Restore project</button>
          {canPurge && (confirming === project.deletionId ? <>
            <button type="button" disabled={pending || !hydrated} onClick={() => void change('purge', project.id, project.deletionId)}>Confirm permanent deletion</button>
            <button type="button" disabled={pending} onClick={() => setConfirming(null)}>Cancel</button>
          </> : <button type="button" disabled={pending || !hydrated} onClick={() => setConfirming(project.deletionId)}>Delete permanently</button>)}
        </div>
      </li>)}
    </ul>
  </>;
}
