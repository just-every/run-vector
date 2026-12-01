import { createUlid } from "../../shared/ids";
import { activeRecipient } from "../notifications/events";
import { administrationContext, audit, commit, guard, ownedRow, SettingsError } from "./transaction";

export async function setProjectMembership(
  db: D1Database, actor: string, projectId: string, operatorId: string, present: boolean,
) {
  const ctx = await administrationContext(db, actor);
  const project = await ownedRow<{ name: string }>(ctx, "projects", projectId);
  const activeOperator = `SELECT 1 FROM operators o WHERE o.id=? AND o.workspace_id=? AND ${activeRecipient}`;
  if (present && !await ctx.db.prepare(activeOperator).bind(operatorId, ctx.workspace).first())
    throw new SettingsError("invalid_project_member", "Choose an active workspace member.", 400);

  const projectGuard = guard(ctx.db,
    "EXISTS(SELECT 1 FROM projects WHERE id=? AND workspace_id=?)", projectId, ctx.workspace);
  if (present) {
    await commit(ctx, [
      projectGuard,
      guard(ctx.db, `EXISTS(${activeOperator})`, operatorId, ctx.workspace),
      ctx.db.prepare(
        `INSERT INTO project_members(id,project_id,operator_id,start_revision,created_at)
         SELECT ?,?,?,revision,? FROM subscription_clock WHERE id=1
         ON CONFLICT(project_id,operator_id) DO NOTHING`,
      ).bind(createUlid(new Date(ctx.at)), projectId, operatorId, ctx.at),
      ...audit(ctx, "project.member_added", projectId, project.name, null, { operatorId }, true),
    ]);
  } else {
    await commit(ctx, [
      projectGuard,
      ctx.db.prepare("DELETE FROM project_members WHERE project_id=? AND operator_id=?").bind(projectId, operatorId),
      ...audit(ctx, "project.member_removed", projectId, project.name, { operatorId }, null, true),
    ]);
  }
}
