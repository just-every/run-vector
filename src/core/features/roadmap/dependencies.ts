import type {RoadmapDependency} from './schema';

// The supplied visibility database scopes issue dependencies to readable issues,
// even when both of their projects are already visible through other issues.
export async function readRoadmapDependencies(db:D1Database,workspaceId:string) {
  const {results}=await db.prepare(`WITH active_projects AS (
    SELECT id FROM projects WHERE workspace_id=? AND archived_at IS NULL
  ), pairs AS (
    SELECT blocking_project_id AS blockingProjectId,blocked_project_id AS blockedProjectId,'direct' AS kind
    FROM project_dependencies WHERE workspace_id=?
    UNION
    SELECT blocker.project_id,blocked.project_id,'derived'
    FROM issue_dependencies edge
    JOIN issues blocker ON blocker.id=edge.blocking_issue_id
    JOIN issues blocked ON blocked.id=edge.blocked_issue_id
    WHERE blocker.project_id<>blocked.project_id
  )
  SELECT pairs.* FROM pairs
  JOIN active_projects blocker ON blocker.id=pairs.blockingProjectId
  JOIN active_projects blocked ON blocked.id=pairs.blockedProjectId
  ORDER BY blockingProjectId,blockedProjectId,kind`).bind(workspaceId,workspaceId).all<Omit<RoadmapDependency,'dateConflict'>>();
  return results;
}
