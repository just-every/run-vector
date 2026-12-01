import { customFieldGroupingPrefix, isCustomFieldGrouping, type IssueListQuery } from '../issues/list-schema'
import { ViewError } from './repository'

/** Personal views may mean “all I can see”; an explicit hidden team or
 * project is unavailable. The request database scopes the actual result. */
export async function requireGuestViewScope(db:D1Database, actor:string, query:IssueListQuery) {
  if (query.team !== 'all' && !await db.prepare('SELECT 1 FROM teams WHERE id=? AND EXISTS(SELECT 1 FROM operators WHERE id=? AND removed_at IS NULL)').bind(query.team,actor).first())
    throw new ViewError('not_found','The selected team is unavailable.',404)
  if (!['all','none'].includes(query.project) && !await db.prepare('SELECT 1 FROM projects WHERE id=?').bind(query.project).first())
    throw new ViewError('not_found','The selected project is unavailable.',404)
  const fields = new Set([query.customField]);
  if (isCustomFieldGrouping(query.grouping)) fields.add(query.grouping.slice(customFieldGroupingPrefix.length));
  fields.delete('');
  if (!fields.size) return;
  const visible = await db.prepare(`SELECT count(*) n FROM custom_field_definitions d
    JOIN teams t ON t.id=d.team_id AND t.workspace_id=d.workspace_id
    WHERE d.type='single_select' AND d.id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify([...fields])).first<number>('n');
  if (visible !== fields.size) throw new ViewError('not_found', 'The selected custom field is unavailable.', 404);
}
