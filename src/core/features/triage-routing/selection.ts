import { guard } from '../administration/transaction';
import type { SourceInput } from '../integrations/source-input';
import type { RegisteredSource } from '../integrations/source-storage';
import { eligibleRoutingAssignee } from './eligibility';
import type { RoutingRule } from './schema';

type Destination = { teamId: string; prefix: string; statusId: string; rule: string | null };

// D1 selects the first eligible workspace rule, then the first eligible rule
// for the source's team. The registered team's Intake is the final candidate.
const selection = `
  SELECT candidate.team_id AS teamId, candidate.prefix, status.id AS statusId, candidate.rule
  FROM (
    SELECT t.id AS team_id, t.identifier_prefix AS prefix, r.value AS rule,
      (config.team_id IS NOT NULL) AS precedence, CAST(r.key AS INTEGER) AS position
    FROM triage_routing_settings config
    JOIN teams home ON home.id=?2 AND home.workspace_id=config.workspace_id AND home.archived_at IS NULL
    JOIN json_each(config.rules_json) r
    JOIN teams t ON t.id=r.value->>'teamId' AND t.workspace_id=config.workspace_id AND t.archived_at IS NULL
    WHERE config.workspace_id=?1
      AND ((config.team_id IS NULL AND home.is_private=0 AND t.is_private=0) OR (config.team_id=home.id AND t.id=home.id))
      AND (
        (r.value->>'match'='source' AND r.value->>'needle'=?3)
        OR (r.value->>'match'='text' AND (
          instr(?4,r.value->>'needle')>0 OR instr(?5,r.value->>'needle')>0 OR instr(?6,r.value->>'needle')>0
        ))
      )
      AND (r.value->>'assigneeId' IS NULL OR EXISTS(
        SELECT 1 FROM operators o WHERE o.id=r.value->>'assigneeId' AND ${eligibleRoutingAssignee}
      ))
    UNION ALL
    SELECT home.id,home.identifier_prefix,NULL,2,0
    FROM teams home WHERE home.workspace_id=?1 AND home.id=?2 AND home.archived_at IS NULL
  ) candidate
  JOIN workflow_statuses status ON status.team_id=candidate.team_id AND status.category='intake'
  ORDER BY candidate.precedence,candidate.position,status.position,status.id LIMIT 1
`;

export async function sourceRouting(db: D1Database, source: RegisteredSource, input: SourceInput) {
  const values = [
    source.workspace_id, source.team_id, source.source_id,
    input.title.toLowerCase(), input.description.toLowerCase(), (input.summary ?? '').toLowerCase(),
  ];
  const chosen = await db.prepare(selection).bind(...values).first<Destination>();
  if (!chosen) return null;
  return {
    ...chosen,
    rule: chosen.rule ? JSON.parse(chosen.rule) as RoutingRule : null,
    // Settings, status, membership and privacy can change between the projection
    // and D1 batch. Recheck the full winning snapshot before writing anything.
    fence: guard(db, `EXISTS(SELECT 1 FROM (${selection}) WHERE teamId=?7 AND prefix=?8 AND statusId=?9 AND rule IS ?10)`,
      ...values, chosen.teamId, chosen.prefix, chosen.statusId, chosen.rule),
  };
}
