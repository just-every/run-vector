import type { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/bindings";
import { readRequestJson } from "../../app/input";
import { administrationId } from "../administration/schema";
import { loadWorkspaceSnapshot } from "../streams";
import { projectMilestones } from "./milestones";
import { getProjectSummary } from "./service";
import { buildProjectUpdateDraft } from "./update-draft";
import { projectUpdateInput } from "./update-schema";
import { latestProjectUpdateAt, postProjectUpdate, projectUpdateAccess } from "./updates";

const noQuery = z.strictObject({});

export function addProjectUpdateRoutes(app: Hono<AppEnvironment>) {
  app.get("/projects/:id/updates/draft", async c => {
    const id = c.req.param("id");
    if (!administrationId.safeParse(id).success || !noQuery.safeParse(c.req.query()).success)
      return c.json({ error: "invalid_request" }, 400);
    const db = c.env.DB;
    const access = await projectUpdateAccess(db, c.get("operatorId"), id);
    if (!access) return c.json({ error: "not_found" }, 404);
    if (!access.canPost) return c.json({ error: "forbidden" }, 403);
    const at = new Date();
    const [snapshot, latest] = await Promise.all([loadWorkspaceSnapshot(db), latestProjectUpdateAt(db, id)]);
    const project = getProjectSummary(snapshot, id, at);
    if (!project) return c.json({ error: "not_found" }, 404);
    const milestones = projectMilestones(snapshot, id, at);
    return c.json(await buildProjectUpdateDraft(db, { ...project, milestones }, latest, access, at));
  });
  app.post("/projects/:id/updates", async c => {
    const id = c.req.param("id");
    if (!administrationId.safeParse(id).success || !noQuery.safeParse(c.req.query()).success)
      return c.json({ error: "invalid_request" }, 400);
    const input = projectUpdateInput.safeParse(await readRequestJson(c.req.raw));
    if (!input.success) return c.json({ error: "invalid_request", message: "Choose a status and enter a Markdown update." }, 400);
    return c.json(await postProjectUpdate(c.env.DB, c.get("operatorId"), id, input.data), 201);
  });
}
