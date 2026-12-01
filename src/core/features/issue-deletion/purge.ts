import { restoredEffectsHeld } from '../data/restore-authority';
import { processDeletedIssueFiles, type FileRemovalEnvironment } from '../file-removal/service';
import { purgeExpiredIssue } from './service';

type Candidate = {
  id: string; identifier: string; version: number; workspace: string; actor: string; actionId: string;
};

/** The erasure batch consumes the exact expired deletion along with the issue.
 * Retry can therefore pick up storage cleanup without repeating the cascade. */
export async function purgeExpiredIssues(env: FileRemovalEnvironment, now: Date) {
  const db = env.DB;
  if (await restoredEffectsHeld(db)) return;
  const at = now.toISOString();
  const candidates = await db.prepare(`SELECT i.id,i.identifier,i.version,t.workspace_id workspace,
    d.deleted_by actor,d.action_id actionId FROM recently_deleted_issues d
    JOIN issues i ON i.id=d.issue_id JOIN teams t ON t.id=i.team_id
    WHERE d.purge_at<=? ORDER BY d.purge_at,d.issue_id LIMIT 20`).bind(at).all<Candidate>();
  for (const issue of candidates.results) {
    try {
      await purgeExpiredIssue(db, issue, at);
      await processDeletedIssueFiles(env, issue.id);
    } catch (error) {
      const pending = await db.prepare('SELECT 1 FROM recently_deleted_issues WHERE action_id=?').bind(issue.actionId).first();
      if (pending) console.error('Issue retention erasure is still pending.', error instanceof Error ? error.name : 'Error');
    }
  }
}
