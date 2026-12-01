// Cross-team provider actions are admitted only while the issue is still in
// the public destination chosen for this very connection during creation.
export const routedSourceCustody = `EXISTS(
  SELECT 1 FROM issue_activity a
  JOIN teams destination ON destination.id=i.team_id AND destination.is_private=0 AND destination.archived_at IS NULL
  JOIN vector_integration_sources source ON source.id=? AND source.workspace_id=destination.workspace_id
  JOIN teams home ON home.id=source.team_id AND home.is_private=0 AND home.archived_at IS NULL
  WHERE a.issue_id=i.id AND a.kind='triage.routed'
    AND a.next_value_json->>'routingTeamId'=destination.id AND a.next_value_json->>'routingSourceId'=source.id
)`;
