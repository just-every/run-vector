import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { privateReads } from '../../../app/read-lifecycle';
import { issueUndoEvent } from '../../issue-undo/ui/receipt';
import { isEditableTarget } from '../../search/ui/command-helpers';
import { projectUndoReceiptSchema } from '../schema';
import { changeDeletedProject } from './actions';
import { projectUndoEvent } from './event';
import '../../issue-undo/ui/notice.css';

type ProjectUndo = ReturnType<typeof projectUndoReceiptSchema.parse>;
export function ProjectUndoNotice() {
  const navigate = useNavigate();
  const [receipt, setReceipt] = useState<ProjectUndo | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const shortcut = useRef(false);

  const undo = useCallback(async () => {
    if (!receipt || pending.current || privateReads.paused || Date.now() >= receipt.expiresAt) return;
    pending.current = true;
    setBusy(true);
    try {
      const { projectId } = await changeDeletedProject('undo', receipt.projectId, receipt.deletionId);
      await navigate({ to: '/app/projects/$projectId', params: { projectId } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The project could not be restored.');
    } finally {
      pending.current = false;
      setBusy(false);
      setReceipt(current => current?.deletionId === receipt.deletionId ? null : current);
    }
  }, [navigate, receipt]);

  useEffect(() => {
    function receive(event: Event) {
      const parsed = projectUndoReceiptSchema.safeParse((event as CustomEvent).detail);
      if (!parsed.success) return;
      shortcut.current = true;
      setError('');
      setReceipt(parsed.data);
    }
    function yieldShortcut() { shortcut.current = false; }
    function clear() { yieldShortcut(); setReceipt(null); setError(''); }
    window.addEventListener(projectUndoEvent, receive);
    window.addEventListener(issueUndoEvent, yieldShortcut);
    window.addEventListener('vector:auth-lost', clear);
    return () => {
      window.removeEventListener(projectUndoEvent, receive);
      window.removeEventListener(issueUndoEvent, yieldShortcut);
      window.removeEventListener('vector:auth-lost', clear);
    };
  }, []);

  useEffect(() => {
    if (!receipt) return;
    const timeout = window.setTimeout(() => setReceipt(null), Math.max(0, receipt.expiresAt - Date.now()));
    function keydown(event: KeyboardEvent) {
      if (!shortcut.current || event.defaultPrevented || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey)
        || event.key.toLowerCase() !== 'z' || !receipt || privateReads.paused || Date.now() >= receipt.expiresAt) return;
      if (isEditableTarget(event.target instanceof HTMLElement ? event.target : null)) return;
      event.preventDefault();
      void undo();
    }
    window.addEventListener('keydown', keydown, true);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener('keydown', keydown, true);
    };
  }, [receipt, undo]);

  if (!receipt && !error) return null;
  return <section className="issue-undo-notice" aria-label="Project Undo" aria-live="polite">
    {error ? <p role="alert">{error}</p> : <div><strong>Project moved to Recently deleted.</strong><p>Undo for 10 seconds · ⌘/Ctrl Z</p></div>}
    <div className="issue-undo-actions">
      {receipt && <button type="button" disabled={busy} onClick={() => void undo()}>{busy ? 'Undoing…' : 'Undo'}</button>}
      <button type="button" disabled={busy} onClick={() => { setReceipt(null); setError(''); }}>Dismiss</button>
    </div>
  </section>;
}
