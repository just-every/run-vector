import { administrationContext, audit, commit, guard, SettingsError } from '../administration/transaction';
import { loadAuthority } from '../roles/authority';
import { decide } from '../roles/policy';
import { settingsActor } from '../settings/repository';
import { activeRoutingTeam, eligibleRoutingAssignee } from './eligibility';
import type { RoutingRule, RoutingView } from './schema';

const destination = `t.workspace_id=?1 AND ${activeRoutingTeam}
  AND ((?2 IS NULL AND t.is_private=0) OR t.id=?2)`;

async function requireTeam(db: D1Database, workspace: string, team: string | null) {
  if (team && !await db.prepare('SELECT 1 FROM teams WHERE id=? AND workspace_id=? AND archived_at IS NULL')
    .bind(team, workspace).first()) {
    throw new SettingsError('not_found', 'This team is unavailable.', 404);
  }
}

export async function readRoutingSettings(db: D1Database, actor: string, team: string | null): Promise<RoutingView> {
  const { workspace_id: workspace } = await settingsActor(db, actor);
  await requireTeam(db, workspace, team);
  const [config, teams, assignees, sources] = await Promise.all([
    db.prepare('SELECT version,rules_json FROM triage_routing_settings WHERE workspace_id=? AND id=?')
      .bind(workspace, team ?? workspace).first<{ version: number; rules_json: string }>(),
    db.prepare(`SELECT t.id,t.name FROM teams t WHERE ${destination} ORDER BY t.name,t.id`)
      .bind(workspace, team).all<{ id: string; name: string }>(),
    db.prepare(`SELECT o.id,o.name FROM operators o WHERE EXISTS(
      SELECT 1 FROM teams t WHERE ${destination} AND ${eligibleRoutingAssignee}
    ) ORDER BY o.name,o.id`).bind(workspace, team).all<{ id: string; name: string }>(),
    db.prepare(`SELECT s.source_id AS id,s.name,t.name AS team FROM vector_integration_sources s
      JOIN teams t ON t.id=s.team_id AND t.workspace_id=s.workspace_id
      WHERE s.workspace_id=?1 AND s.enabled=1 AND s.revoked_at IS NULL AND t.archived_at IS NULL
        AND ((?2 IS NULL AND t.is_private=0) OR t.id=?2) ORDER BY s.name,t.name,s.source_id`)
      .bind(workspace, team).all<RoutingView['sources'][number]>(),
  ]);
  await requireTeam(db, workspace, team);
  const teamsInScope = team ? [team] : [];
  const authority = await loadAuthority(db, actor, teamsInScope);
  const row = team ? 'triage-routing.team' : 'triage-routing.workspace';
  if (!authority || authority.workspace !== workspace || decide(authority, { row, teams: teamsInScope }) !== 'allow') {
    throw new SettingsError('forbidden', 'Your current role cannot manage these rules.', 403);
  }
  const stored: (RoutingRule & { needle: string })[] = config ? JSON.parse(config.rules_json) : [];
  return {
    version: config?.version ?? 0, rules: stored.map(({ needle, ...rule }) => rule),
    teams: teams.results, assignees: assignees.results, sources: sources.results,
  };
}

export async function saveRoutingSettings(
  db: D1Database, actor: string, team: string | null, update: Pick<RoutingView, 'version' | 'rules'>,
) {
  const ctx = await administrationContext(db, actor);
  const scope = team ?? ctx.workspace;
  await requireTeam(db, ctx.workspace, team);
  const config = await ctx.db.prepare('SELECT version,json_array_length(rules_json) AS count FROM triage_routing_settings WHERE workspace_id=? AND id=?')
    .bind(ctx.workspace, scope).first<{ version: number; count: number }>();
  if ((config?.version ?? 0) !== update.version) {
    throw new SettingsError('stale_triage_rules', 'Reload the current rules before saving.', 409);
  }

  // Keep the displayed match as entered and prepare a case-insensitive needle for D1.
  const encoded = JSON.stringify(update.rules.map(rule => ({
    ...rule, needle: rule.match === 'text' ? rule.value.toLowerCase() : rule.value,
  })));
  const selectionsValid = `(?2 IS NULL OR EXISTS(
    SELECT 1 FROM teams WHERE id=?2 AND workspace_id=?1 AND archived_at IS NULL
  )) AND NOT EXISTS(
    SELECT 1 FROM json_each(?3) r WHERE NOT EXISTS(
      SELECT 1 FROM teams t WHERE t.id=r.value->>'teamId' AND ${destination}
        AND (r.value->>'assigneeId' IS NULL OR EXISTS(
          SELECT 1 FROM operators o WHERE o.id=r.value->>'assigneeId' AND ${eligibleRoutingAssignee}
        ))
    )
  )`;
  if (!await ctx.db.prepare(`SELECT ${selectionsValid} AS valid`).bind(ctx.workspace, team, encoded).first<number>('valid')) {
    throw new SettingsError('invalid_triage_destination', 'Choose an available Intake team and assignee for every rule.', 400);
  }

  const version = update.version + 1;
  await commit(ctx, [
    guard(ctx.db, selectionsValid, ctx.workspace, team, encoded),
    guard(ctx.db, 'COALESCE((SELECT version FROM triage_routing_settings WHERE workspace_id=? AND id=?),0)=?', ctx.workspace, scope, update.version),
    ctx.db.prepare(`
      INSERT INTO triage_routing_settings(id,workspace_id,team_id,version,rules_json,updated_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(workspace_id,id) DO UPDATE SET version=excluded.version,rules_json=excluded.rules_json,updated_at=excluded.updated_at
    `).bind(scope, ctx.workspace, team, version, encoded, ctx.at),
    ...audit(ctx, 'triage.routing.updated', scope, 'Triage routing rules', config, { version, count: update.rules.length }),
  ]);
  return { version, rules: update.rules };
}
