import { createUlid } from "../../shared/ids";
import { projectUpdateChannelEvent } from "../integrations/channels/project-updates";
import { IntegrationError } from "../integrations/errors";
import { projectUpdateNotices } from "../notifications/project-updates";
import { projectPrivateTeams, projectUpdateVisible } from "../roles/visibility-sql";
import type { ProjectUpdate, ProjectUpdateInput } from "./update-schema";

const updateProjection = `u.id,u.status,u.body,u.created_at AS createdAt,
  COALESCE(o.name,'Former member') AS author`;
const postingMember = `(o.role IN('owner','admin') OR (o.role='member' AND (
  p.lead_operator_id=o.id OR EXISTS(SELECT 1 FROM issues i JOIN team_members m ON m.team_id=i.team_id
    WHERE i.project_id=p.id AND m.operator_id=o.id))))`;
const audience = `(SELECT json_group_array(id) FROM (
  ${projectPrivateTeams('p.id','p.workspace_id')} ORDER BY t.id))`;
const postingAccess = `${postingMember} AND ${projectUpdateVisible("o", "'[]'", "p")}`;

export async function projectUpdateAccess(db: D1Database, actor: string, projectId: string) {
  return db.prepare(`SELECT ${audience} AS audience, p.created_at AS createdAt,
    (${postingAccess}) AS canPost
    FROM projects p JOIN operators o ON o.workspace_id=p.workspace_id
    WHERE p.id=? AND o.id=? AND o.removed_at IS NULL`)
    .bind(projectId, actor).first<{ audience: string; createdAt: string; canPost: number }>();
}

export async function readProjectUpdates(db: D1Database, projectId: string) {
  return (await db.prepare(`SELECT ${updateProjection} FROM project_updates u
    LEFT JOIN operators o ON o.id=u.author_id WHERE u.project_id=?
    ORDER BY u.created_at DESC,u.id DESC`).bind(projectId).all<ProjectUpdate>()).results;
}

export async function latestProjectUpdateAt(db: D1Database, projectId: string) {
  return db.prepare(`SELECT created_at FROM project_updates WHERE project_id=?
    ORDER BY created_at DESC,id DESC LIMIT 1`).bind(projectId).first<string>("created_at");
}

export async function postProjectUpdate(db: D1Database, actor: string, projectId: string, input: ProjectUpdateInput) {
  const access = await projectUpdateAccess(db, actor, projectId);
  if (!access) throw new IntegrationError(404, "not_found", "Project is unavailable.");
  if (!access.canPost) throw new IntegrationError(403, "forbidden", "You cannot post updates to this project.");

  const receipt = () => db.prepare(`SELECT ${updateProjection},u.author_id AS authorId FROM project_updates u
    LEFT JOIN operators o ON o.id=u.author_id WHERE u.project_id=? AND u.request_id=?`)
    .bind(projectId, input.requestId).first<ProjectUpdate & { authorId: string }>();
  const unchanged = (previous: Awaited<ReturnType<typeof receipt>>) => {
    if (!previous) return null;
    const { authorId, ...update } = previous;
    if (authorId !== actor || update.status !== input.status || update.body !== input.body)
      throw new IntegrationError(409, "update_request_conflict", "This update request has already been used.");
    return update;
  };
  const existing = unchanged(await receipt());
  if (existing) return existing;
  const audienceChanged = () => new IntegrationError(409, "project_audience_changed",
    "Project access changed. Reopen the draft before posting.");
  if (access.audience !== input.audience) throw audienceChanged();

  const now = new Date();
  const id = createUlid(now);
  await db.batch([
    db.prepare(`INSERT INTO project_updates(id,project_id,author_id,request_id,status,body,audience,created_at)
      SELECT ?,p.id,o.id,?,?,?,${audience},?
      FROM projects p JOIN operators o ON o.workspace_id=p.workspace_id
      WHERE p.id=? AND o.id=? AND o.removed_at IS NULL AND (${postingAccess}) AND ${audience}=?
      ON CONFLICT(project_id,request_id) DO NOTHING`)
      .bind(id, input.requestId, input.status, input.body, now.toISOString(), projectId, actor, input.audience),
    projectUpdateNotices(db, id),
    projectUpdateChannelEvent(db, id),
  ]);
  const update = unchanged(await receipt());
  if (!update) throw audienceChanged();
  return update;
}
