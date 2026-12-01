import { administrationContext, audit, commit, guard, SettingsError } from '../administration/transaction'
import { fieldManagementFence } from './authority'
import { readIssueTypeSettings, type IssueTypeSettings } from './issue-type-schema'

export async function saveIssueTypeSettings(source: D1Database, actor: string, team: string,
  settings: IssueTypeSettings, expected: IssueTypeSettings) {
  const ctx = await administrationContext(source, actor)
  const authority = await fieldManagementFence(ctx.db, actor, team)
  const current = await ctx.db.prepare('SELECT name,issue_types_json FROM teams WHERE id=? AND workspace_id=? AND archived_at IS NULL')
    .bind(team, ctx.workspace).first<{ name: string; issue_types_json: string | null }>()
  if (!current) throw new SettingsError('not_found', 'This team is unavailable.', 404)
  if (JSON.stringify(readIssueTypeSettings(current.issue_types_json)) !== JSON.stringify(expected))
    throw new SettingsError('conflict', 'Issue type settings changed. Reload the team and try again.', 409)
  const required = [...new Set(settings.types.flatMap(type => type.requiredFieldIds))]
  const requirements = JSON.stringify(required)
  const validFields = `NOT EXISTS(SELECT 1 FROM json_each(?) f WHERE NOT EXISTS(
    SELECT 1 FROM main.custom_field_definitions d WHERE d.id=f.value AND d.team_id=? AND d.type='single_select'))`
  if (!(await ctx.db.prepare(`SELECT ${validFields} valid`).bind(requirements, team).first<number>('valid')))
    throw new SettingsError('invalid_option', 'Required fields must belong to this team.', 400)
  await commit(ctx, [
    guard(ctx.db, authority.sql, ...authority.values),
    guard(ctx.db, 'EXISTS(SELECT 1 FROM teams WHERE id=? AND workspace_id=? AND archived_at IS NULL AND issue_types_json IS ?)', team, ctx.workspace, current.issue_types_json),
    guard(ctx.db, validFields, requirements, team),
    ctx.db.prepare('UPDATE teams SET issue_types_json=?,updated_at=? WHERE id=?').bind(JSON.stringify(settings), ctx.at, team),
    ...audit(ctx, 'team.issue_types_updated', team, current.name, expected, settings),
  ])
}
