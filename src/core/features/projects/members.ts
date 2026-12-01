import { visibleDirectoryPerson } from "../roles/visibility-sql";

type ProjectMember = { id: string; name: string };

/** The project and directory use the same visibility as their native read doors. */
export async function readProjectMembers(db: D1Database, workspace: string, actor: string, projectId?: string) {
  const rows = await db.prepare(
    `SELECT p.id AS projectId,o.id,o.name
     FROM project_members m
     JOIN projects p ON p.id=m.project_id AND p.workspace_id=?
     JOIN operators o ON o.id=m.operator_id AND o.workspace_id=p.workspace_id
     WHERE (o.removed_at IS NULL OR o.suspended_at IS NOT NULL) AND ${visibleDirectoryPerson("o", "?")}
     ${projectId === undefined ? "" : "AND p.id=?"}
     ORDER BY o.name,o.id`,
  ).bind(workspace, actor, ...(projectId === undefined ? [] : [projectId])).all<ProjectMember & { projectId: string }>();
  const rosters = new Map<string, ProjectMember[]>();
  for (const { projectId, id, name } of rows.results) {
    const roster = rosters.get(projectId) ?? [];
    roster.push({ id, name });
    rosters.set(projectId, roster);
  }
  return rosters;
}
