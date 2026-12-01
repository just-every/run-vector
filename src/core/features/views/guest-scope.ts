import type { IssueListQuery } from '../issues/list-schema'
import { ViewError } from './repository'

/** Personal views may mean “all I can see”; explicit filters must be visible.
 * The request database scopes the actual result. */
export async function requireGuestViewScope(db:D1Database, actor:string, query:IssueListQuery) {
  if (query.team !== 'all' && !await db.prepare('SELECT 1 FROM teams WHERE id=? AND EXISTS(SELECT 1 FROM operators WHERE id=? AND removed_at IS NULL)').bind(query.team,actor).first())
    throw new ViewError('not_found','The selected team is unavailable.',404)
  if (!['all','none'].includes(query.project) && !await db.prepare('SELECT 1 FROM projects WHERE id=?').bind(query.project).first())
    throw new ViewError('not_found','The selected project is unavailable.',404)
  if (!['all','none'].includes(query.label) && !await db.prepare("SELECT 1 FROM labels WHERE id=? AND (team_id IS NULL OR ?='all' OR team_id=?)").bind(query.label,query.team,query.team).first())
    throw new ViewError('not_found','The selected label is unavailable for this team.',404)
}
