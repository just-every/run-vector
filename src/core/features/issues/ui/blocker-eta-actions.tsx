import { useEffect, useRef, useState, type ReactNode } from 'react';
import { fetchJson, useApiResource } from '../../../app/api-client';
import { blockerEtaListSchema } from '../../notification-followups/blocker-eta-schema';

export function BlockerEtaActions({ issue, version, disabled, children }: {
  issue: string;
  version: number;
  disabled: boolean;
  children: (action: (blocker: string) => ReactNode) => ReactNode;
}) {
  const url = `/api/issues/${encodeURIComponent(issue)}/blocker-etas`;
  const state = useApiResource(url, blockerEtaListSchema, 30_000);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const lastVersion = useRef(version);
  const { reload } = state;
  useEffect(() => {
    if (lastVersion.current === version) return;
    lastVersion.current = version;
    reload();
  }, [version, reload]);

  async function change(blocker: string, id: string | null) {
    setPending(true);
    setFailure('');
    try {
      const receipt = await fetchJson(id ? `${url}/${encodeURIComponent(id)}` : url, blockerEtaListSchema, id
        ? { method: 'DELETE' }
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ blocker }) });
      state.publishReceipt(() => receipt);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'The ETA follow-up could not be changed.');
      reload();
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {children((identifier) => {
        const row = state.data?.blockers.find(blocker => blocker.identifier === identifier);
        if (!row) return null;
        return (
          <span className="dependency-actions">
            {row.id && <span role="status">
              {row.settledAt ? 'Follow-up date reached' : row.promisedDate
                ? <>Promised for <time dateTime={row.promisedDate}>{row.promisedDate}</time></>
                : 'ETA requested'}
            </span>}
            <button type="button" disabled={disabled || pending || !!state.error}
              aria-label={row.id ? `Stop ETA follow-ups for ${identifier}` : `Ask ${identifier} assignee for ETA`}
              onClick={() => void change(identifier, row.id)}>
              {row.id ? 'Stop follow-ups' : 'Ask for ETA'}
            </button>
          </span>
        );
      })}
      {(failure || state.error) && <p role="alert">
        {failure || state.error?.message}{' '}
        <button type="button" disabled={pending || state.loading} onClick={() => {
          setFailure('');
          reload();
        }}>Reload ETA follow-ups</button>
      </p>}
    </>
  );
}
