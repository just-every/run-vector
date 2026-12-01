import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { z } from 'zod';
import { fetchJson, useApiResource } from '../../app/api-client';
import { SectionGate } from '../settings/ui/shell/section-gate';
import { SectionPage, Skeleton } from '../settings/ui/shell/section-page';
import { useSettingsShell } from '../settings/ui/shell/settings-context';
import { DeletionSettings } from './retention-settings';
import { deletionReceiptSchema } from './ui';

const deletedSchema = z.object({
  identifier: z.string(), title: z.string(), team: z.string(), deletedBy: z.string().nullable(),
  deletedAt: z.string(), purgeAt: z.string(), version: z.number(),
});
const recentlyDeletedSchema = z.object({
  retentionDays: z.number(),
  membersDeleteTeamIssues: z.number(),
  issues: z.array(deletedSchema),
});

export function RecentlyDeletedSection({ team }: { team?: string }) {
  return <SectionGate section="recently-deleted" title="Recently deleted">
    <SectionPage title="Recently deleted" legacy>
      {team && <Link to="/app/settings/recently-deleted">All teams</Link>}
      <RecentlyDeletedList team={team} />
    </SectionPage>
  </SectionGate>;
}

function RecentlyDeletedList({ team }: { team?: string }) {
  const { role } = useSettingsShell();
  const leader = role === 'owner' || role === 'admin';
  const resource = useApiResource('/api/settings/recently-deleted' + (team ? '?team=' + encodeURIComponent(team) : ''), recentlyDeletedSchema);
  const [pending, setPending] = useState<string>();
  const [confirmation, setConfirmation] = useState<string>();
  const [restored, setRestored] = useState<string>();
  const [error, setError] = useState('');

  async function act(issue: z.infer<typeof deletedSchema>, permanent: boolean) {
    setPending(issue.identifier);
    setError('');
    try {
      const path = '/api/issues/' + issue.identifier;
      if (permanent) {
        const receipt = await fetchJson(path + '/trash', deletionReceiptSchema, {
          method: 'DELETE', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ expectedVersion: issue.version, confirmed: true }),
        });
        window.dispatchEvent(new CustomEvent('vector:issue-deleted', { detail: receipt }));
      } else {
        await fetchJson(path + '/restore', z.object({ identifier: z.string() }), { method: 'POST' });
        setRestored(issue.identifier);
      }
      setConfirmation(undefined);
      resource.refreshAfterMutation();
      window.dispatchEvent(new Event('vector:issues-changed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The issue could not be updated.');
    } finally {
      setPending(undefined);
    }
  }

  if (resource.error) return <p role="alert">Recently deleted could not load. <button onClick={resource.reload}>Retry</button></p>;
  if (!resource.data) return <Skeleton />;
  const { retentionDays, membersDeleteTeamIssues, issues } = resource.data;
  return <>
    {leader && !team && <DeletionSettings owner={role === 'owner'} retentionDays={retentionDays}
      membersDeleteTeamIssues={Boolean(membersDeleteTeamIssues)} onSaved={resource.refreshAfterMutation} />}
    {error && <p role="alert">{error}</p>}
    {restored && <p role="status"><Link to="/app/issues/$identifier" params={{ identifier: restored }}>{restored}</Link> restored.</p>}
    {issues.length === 0 ? <p>No issues in Recently deleted.</p> : <ul className="activity-list">
      {issues.map(issue => <li key={issue.identifier}>
        <strong>{issue.identifier} · {issue.title}</strong>
        <p>{issue.team} · Deleted by {issue.deletedBy ?? 'Former operator'} on <time dateTime={issue.deletedAt}>{issue.deletedAt.slice(0, 16).replace('T', ' ')} UTC</time>.
          {' '}Restorable until <time dateTime={issue.purgeAt}>{issue.purgeAt.slice(0, 16).replace('T', ' ')} UTC</time>.</p>
        <button type="button" aria-label={`Restore ${issue.identifier}`} disabled={Boolean(pending)} onClick={() => void act(issue, false)}>Restore</button>{' '}
        {leader && (confirmation === issue.identifier
          ? <span role="group" aria-label={`Permanently delete ${issue.identifier}`}>
              <p>Permanently delete {issue.identifier} and its discussion and files?</p>
              <button type="button" disabled={Boolean(pending)} onClick={() => void act(issue, true)}>Confirm permanent deletion</button>{' '}
              <button type="button" disabled={Boolean(pending)} onClick={() => setConfirmation(undefined)}>Cancel</button>
            </span>
          : <button type="button" disabled={Boolean(pending)} aria-label={`Delete ${issue.identifier} permanently`} onClick={() => setConfirmation(issue.identifier)}>Delete permanently</button>)}
      </li>)}
    </ul>}
  </>;
}
