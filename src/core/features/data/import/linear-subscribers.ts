import type { Json, SourceBundle } from '../../../../../vendor/base/import-kit/src/d1/index';
import { visibleTeam } from '../../roles/visibility-sql';
import { apiIssue } from './api-file';

export const activeSubscriber = (operator: string, team: string) => `${operator}.removed_at IS NULL
  AND EXISTS(SELECT 1 FROM main.vector_auth_operators m JOIN main.oa_operators a ON a.id=m.auth_id
    WHERE m.operator_id=${operator}.id AND a.status='active')
  AND ${visibleTeam(operator, team)}`;

export async function linearSubscribers(db: D1Database, workspace: string, source: SourceBundle) {
  const emails = new Set<string>();
  for (const record of source.records) {
    for (const subscriber of apiIssue(record.payload as Record<string, Json>)?.subscribers ?? []) emails.add(subscriber.email);
  }
  const result = new Map<string, string>();
  const selected = [...emails];
  for (let start = 0; start < selected.length; start += 200) {
    const rows = await db.prepare(`SELECT t.id AS team_id,o.id,lower(o.email) AS email FROM operators o
      JOIN teams t ON t.workspace_id=o.workspace_id WHERE o.workspace_id=?
      AND lower(o.email) IN (SELECT value FROM json_each(?)) AND ${activeSubscriber('o', 't.id')}`)
      .bind(workspace, JSON.stringify(selected.slice(start, start + 200))).all<{team_id: string; id: string; email: string}>();
    for (const row of rows.results) result.set(row.team_id + ':' + row.email, row.id);
  }
  return result;
}
