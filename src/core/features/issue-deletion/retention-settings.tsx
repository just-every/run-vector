import { useState } from 'react';
import { z } from 'zod';
import { fetchJson } from '../../app/api-client';

export function DeletionSettings({ owner, retentionDays, membersDeleteTeamIssues, onSaved }: {
  owner: boolean; retentionDays: number; membersDeleteTeamIssues: boolean; onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function save(setting: 'retention' | 'member-deletion', value: number | boolean) {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await fetchJson('/api/settings/recently-deleted/' + setting, z.object({ value: z.union([z.number(), z.boolean()]) }), {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value }),
      });
      onSaved();
      setMessage('Deletion settings saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Deletion settings could not be saved.');
    } finally {
      setBusy(false);
    }
  }
  return <section>
    {owner && <form key={retentionDays} onSubmit={event => {
      event.preventDefault();
      void save('retention', Number(new FormData(event.currentTarget).get('days')));
    }}>
      <label>Retention for new deletions (days) <input name="days" required type="number" min={7} max={90} defaultValue={retentionDays} /></label>{' '}
      <button type="submit" disabled={busy}>Save retention</button>
    </form>}
    <form key={String(membersDeleteTeamIssues)} onSubmit={event => {
      event.preventDefault();
      void save('member-deletion', new FormData(event.currentTarget).has('allowed'));
    }}>
      <label><input type="checkbox" name="allowed" defaultChecked={membersDeleteTeamIssues} /> Allow members to delete issues in their teams</label>{' '}
      <button type="submit" disabled={busy}>Save member permissions</button>
    </form>
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
