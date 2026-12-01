import { IntegrationError } from "../integrations/errors";
import { activeHealthLabel } from "../projects/ui/helpers";
import { projectMilestones } from "../projects/milestones";
import { getProjectSummary } from "../projects/service";
import { loadWorkspaceSnapshot } from "../streams";
import type { UpdateInput, UpdateKind } from "./schema";

export async function updateDraft(
  db: D1Database,
  kind: UpdateKind,
  id: string,
  workspace: string,
  timezone: string,
  since: string | null,
  now: Date,
): Promise<UpdateInput> {
  if (kind === "initiative") {
    const tally = await db.prepare(`WITH RECURSIVE scope(id) AS (
      SELECT id FROM initiatives WHERE id=? AND workspace_id=?
      UNION SELECT n.id FROM initiatives n JOIN scope ON scope.id=n.parent_id WHERE n.workspace_id=?
    ), linked AS (
      SELECT DISTINCT p.id,p.lifecycle FROM scope JOIN initiative_projects link ON link.initiative_id=scope.id
      JOIN projects p ON p.id=link.project_id AND p.workspace_id=?
      WHERE p.archived_at IS NULL AND (
        NOT EXISTS(SELECT 1 FROM main.issues i WHERE i.project_id=p.id)
        OR EXISTS(SELECT 1 FROM issues i JOIN teams t ON t.id=i.team_id
          WHERE i.project_id=p.id AND t.is_private=0))
    )
    SELECT count(*) total,count(CASE WHEN lifecycle='completed' THEN 1 END) completed FROM linked`)
      .bind(id, workspace, workspace, workspace).first<{ total: number; completed: number }>();
    return { status: "on-track", body: `**Project progress:** ${tally!.completed} of ${tally!.total} projects complete.\n\n**Next steps**\n\n**Risks**` };
  }

  // A draft can become shared Markdown. Use public-team facts even when the
  // author can see private issues and their dependencies.
  const publicTeams = await db.prepare("SELECT id FROM teams WHERE is_private=0 AND workspace_id=?")
    .bind(workspace).all<{ id: string }>();
  const teamIds = new Set(publicTeams.results.map(team => team.id));
  const snapshot = await loadWorkspaceSnapshot(db);
  const issues = snapshot.issues.filter(issue => teamIds.has(issue.teamId));
  const ids = new Set(issues.map(issue => issue.id));
  if (!snapshot.workspace) throw new Error("Workspace settings are missing.");
  const publicSnapshot = {
    ...snapshot, workspace: { ...snapshot.workspace, timezone }, issues,
    dependencies: snapshot.dependencies.filter(link => ids.has(link.blockedIssueId) && ids.has(link.blockingIssueId)),
  };
  const project = getProjectSummary(publicSnapshot, id, now);
  if (!project) throw new IntegrationError(404, "not_found", "The update panel is unavailable.");

  const changed = await db.prepare(`SELECT
    (SELECT count(DISTINCT m.identifier) FROM project_membership_events m
      JOIN issues i ON i.project_id=m.project_id AND i.identifier=m.identifier
      JOIN teams t ON t.id=i.team_id AND t.is_private=0
      WHERE m.project_id=? AND m.direction='added' AND m.occurred_at>? AND m.occurred_at<=?) added,
    (SELECT count(*) FROM issues i JOIN teams t ON t.id=i.team_id AND t.is_private=0
      WHERE i.project_id=? AND i.completed_at>? AND i.completed_at<=?) completed`)
    .bind(id, since ?? "", now.toISOString(), id, since ?? "", now.toISOString())
    .first<{ added: number; completed: number }>();
  const slipped = projectMilestones(publicSnapshot, id, now).filter(milestone => milestone.slipped).length;
  const body = [
    `**Computed health:** ${activeHealthLabel(project.health) ?? "Unavailable for this project status"}`,
    `**Progress:** ${project.progress.completed} of ${project.progress.total} issues complete.`,
    `**${since ? "Since the last update" : "To date"}:** ${changed!.completed} issues completed, ${changed!.added} added. **Slipped milestones:** ${slipped}.`,
    "**Next steps**",
    "**Risks**",
  ].join("\n\n");
  const status = project.health === "blocked" ? "off-track" : project.health === "at-risk" ? "at-risk" : "on-track";
  return { status, body };
}
