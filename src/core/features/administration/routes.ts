import {changeHierarchy,hierarchySchema} from "../sub-teams/hierarchy";
import {createSlackChannel} from '../integrations/channels/settings';
import {integrationOwner} from '../integrations/authority';
import {setTeamPrivacy} from '../team-membership/privacy';
import { saveCycleSchedule } from "../cycle-schedule/settings";
import { previewHousekeeping, saveHousekeeping } from "../housekeeping/settings";
import { housekeepingSchema } from "../housekeeping/schema";
import type { Hono, Context } from "hono";
import type { z } from "zod";
import type { AppEnvironment } from "../../app/bindings";
import { readRequestJson } from "../../app/input";
import * as schema from "./schema";
import { readAdministration, readCycle } from "./read";
import { SettingsError } from "./transaction";
import {
  createTeam,
  setTeamCreation,
  updateTeam,
  createStatus,
  renameStatus,
  reorderStatuses,
  removeStatus,
} from "./teams";
import { createLabel, updateLabel, removeLabel, setLabelCreation, mergeLabel } from "./labels";
import { createProject, updateProject } from "./projects";
import { deleteProject, listDeletedProjects, restoreProject, saveProjectRetention } from "../project-deletion/service";
import { permanentlyDeleteProject } from "../project-deletion/purge";
import { projectDeletionVersion, projectRetentionSchema } from "../project-deletion/schema";
import { createCycle } from "./cycles";
import { projectDetail } from "../projects/read";
import {
  createProjectMilestone, updateProjectMilestone,
  reorderProjectMilestones, removeProjectMilestone,
} from "./project-milestones";

export function addAdministrationRoutes(app: Hono<AppEnvironment>) {
  const read = async (c: Context<AppEnvironment>) =>
    c.json(await readAdministration(c.env.DB, c.get("operatorId")));
  const readMilestoneProject = async (c: Context<AppEnvironment>) => {
    const project = await projectDetail(c.env.DB, c.get("operatorId"), c.req.param("id")!);
    if (!project) throw new SettingsError("not_found", "Project is unavailable.", 404);
    return c.json(project);
  };
  const handle =
    (run: (c: Context<AppEnvironment>) => Promise<Response>) =>
    async (c: Context<AppEnvironment>) => {
      for (const id of Object.values(c.req.param()))
        if (!schema.administrationId.safeParse(id).success)
          return c.json({ error: "invalid_request" }, 400);
      try {
        return await run(c);
      } catch (error) {
        if (error instanceof SettingsError)
          return c.json(
            { error: error.code, message: error.message },
            error.status,
          );
        throw error;
      }
    };
  const mutation = <T extends z.ZodType>(
    input: T,
    run: (c: Context<AppEnvironment>, body: z.output<T>) => Promise<unknown>,
    respond: (c: Context<AppEnvironment>) => Promise<Response> = read,
  ) =>
    handle(async (c) => {
      const parsed = input.safeParse(await readRequestJson(c.req.raw));
      if (!parsed.success)
        return c.json(
          {
            error: "invalid_request",
            message: parsed.error.issues
              .map(
                (issue) =>
                  `${issue.path.join(".") || "Input"}: ${issue.message}`,
              )
              .join(" "),
            issues: parsed.error.issues,
          },
          400,
        );
      await run(c, parsed.data);
      return respond(c);
    });
  app.get("/settings/administration", handle(read));
  app.put('/settings/teams/:id/privacy',mutation(schema.teamPrivacySchema,(c,b)=>setTeamPrivacy(c.env.DB,c.get('operatorId'),c.req.param('id')!,b.isPrivate)));
  app.put("/settings/teams/creation", mutation(schema.teamCreationPermissionSchema, (c,b) => setTeamCreation(c.env.DB,c.get("operatorId"),b.membersMayCreate)));
  app.post(
    "/settings/teams",
    mutation(schema.teamCreateSchema, async (c, b) =>
      createTeam(c.env.DB, c.get("operatorId"), b, b.createSlackChannel ? await createSlackChannel(c.env,await integrationOwner(c.env,c.req.raw),b.identifierPrefix,'team') : undefined).then(() => {}),
    ),
  );
  app.put("/settings/teams/:id/hierarchy",mutation(hierarchySchema,(c,b)=>changeHierarchy(c.env.DB,c.get("operatorId"),c.req.param("id")!,b)));
  app.patch(
    "/settings/teams/:id",
    mutation(schema.teamUpdateSchema, (c, b) =>
      updateTeam(c.env.DB, c.get("operatorId"), c.req.param("id")!, b),
    ),
  );
  app.post(
    "/settings/teams/:id/statuses",
    mutation(schema.statusCreateSchema, (c, b) =>
      createStatus(c.env.DB, c.get("operatorId"), c.req.param("id")!, b),
    ),
  );
  app.put(
    "/settings/teams/:id/statuses/order",
    mutation(schema.statusReorderSchema, (c, b) =>
      reorderStatuses(
        c.env.DB,
        c.get("operatorId"),
        c.req.param("id")!,
        b.statusIds,
      ),
    ),
  );
  app.patch(
    "/settings/teams/:id/statuses/:statusId",
    mutation(schema.statusRenameSchema, (c, b) =>
      renameStatus(
        c.env.DB,
        c.get("operatorId"),
        c.req.param("id")!,
        c.req.param("statusId")!,
        b.name,
      ),
    ),
  );
  app.delete(
    "/settings/teams/:id/statuses/:statusId",
    mutation(schema.statusRemoveSchema, (c, b) =>
      removeStatus(
        c.env.DB,
        c.get("operatorId"),
        c.req.param("id")!,
        c.req.param("statusId")!,
        b.destinationStatusId,
      ),
    ),
  );
  app.post("/settings/labels/:id/merge", mutation(schema.labelMergeSchema, (c,b) => mergeLabel(c.env.DB,c.get("operatorId"),c.req.param("id")!,b.destinationLabelId)));
  app.put("/settings/labels/creation", mutation(schema.labelCreationPermissionSchema, (c,b) => setLabelCreation(c.env.DB,c.get("operatorId"),b.membersMayCreate)));
  app.post(
    "/settings/labels",
    mutation(schema.labelCreateSchema, (c, b) =>
      createLabel(c.env.DB, c.get("operatorId"), b),
    ),
  );
  app.patch(
    "/settings/labels/:id",
    mutation(schema.labelUpdateSchema, (c, b) =>
      updateLabel(c.env.DB, c.get("operatorId"), c.req.param("id")!, b),
    ),
  );
  app.delete(
    "/settings/labels/:id",
    handle(async (c) => {
      await removeLabel(c.env.DB, c.get("operatorId"), c.req.param("id")!);
      return read(c);
    }),
  );
  app.post(
    "/settings/projects",
    mutation(schema.projectCreateSchema, async (c, b) =>
      createProject(c.env.DB, c.get("operatorId"), b, b.createSlackChannel ? await createSlackChannel(c.env,await integrationOwner(c.env,c.req.raw),b.name,'project') : undefined).then(() => {}),
    ),
  );
  app.patch(
    "/settings/projects/:id",
    mutation(schema.projectUpdateSchema, (c, b) =>
      updateProject(c.env.DB, c.get("operatorId"), c.req.param("id")!, b),
    ),
  );
  app.delete(
    "/settings/projects/:id",
    handle(async (c) => {
      const undo = await deleteProject(c.env.DB, c.get("operatorId"), c.req.param("id")!);
      return c.json({ ...await readAdministration(c.env.DB, c.get("operatorId")), undo });
    }),
  );
  app.get("/settings/project-deletions", handle(async (c) =>
    c.json(await listDeletedProjects(c.env.DB, c.get("operatorId")))));
  app.put("/settings/project-deletions/retention", mutation(projectRetentionSchema,
    (c, body) => saveProjectRetention(c.env.DB, c.get("operatorId"), body.days),
    async (c) => c.json(await listDeletedProjects(c.env.DB, c.get("operatorId")))));
  for (const action of ["undo", "restore", "purge"] as const) {
    app.post(`/settings/project-deletions/:id/${action}`, handle(async (c) => {
      const parsed = projectDeletionVersion.safeParse(await readRequestJson(c.req.raw));
      if (!parsed.success) return c.json({ error: "invalid_request", message: "Choose a current project deletion." }, 400);
      const args = [c.env.DB, c.get("operatorId"), c.req.param("id")!, parsed.data.deletionId] as const;
      return c.json(action === "purge" ? await permanentlyDeleteProject(...args) : await restoreProject(...args, action === "undo"));
    }));
  }
  app.post(
    "/settings/projects/:id/milestones",
    mutation(schema.projectMilestoneCreateSchema, (c, body) =>
      createProjectMilestone(c.env.DB, c.get("operatorId"), c.req.param("id")!, body),
    readMilestoneProject),
  );
  app.patch(
    "/settings/projects/:id/milestones/:milestoneId",
    mutation(schema.projectMilestoneUpdateSchema, (c, body) =>
      updateProjectMilestone(c.env.DB, c.get("operatorId"), c.req.param("id")!, c.req.param("milestoneId")!, body),
    readMilestoneProject),
  );
  app.put(
    "/settings/projects/:id/milestones/order",
    mutation(schema.projectMilestoneOrderSchema, (c, body) =>
      reorderProjectMilestones(c.env.DB, c.get("operatorId"), c.req.param("id")!, body.milestoneIds),
    readMilestoneProject),
  );
  app.delete(
    "/settings/projects/:id/milestones/:milestoneId",
    handle(async (c) => {
      await removeProjectMilestone(c.env.DB, c.get("operatorId"), c.req.param("id")!, c.req.param("milestoneId")!);
      return readMilestoneProject(c);
    }),
  );
  app.post(
    "/settings/cycles",
    mutation(schema.cycleCreateSchema, (c, b) =>
      createCycle(c.env.DB, c.get("operatorId"), b),
    ),
  );
  app.put("/settings/teams/:id/cycle-schedule", mutation(schema.cycleScheduleSchema, (c,b) => saveCycleSchedule(c.env.DB,c.get("operatorId"),c.req.param("id")!,b)));
  app.put("/settings/teams/:id/housekeeping", mutation(housekeepingSchema, (c,b) => saveHousekeeping(c.env.DB,c.get("operatorId"),c.req.param("id")!,b)));
  app.post("/settings/teams/:id/housekeeping/preview", handle(async (c) => {
    const parsed = housekeepingSchema.safeParse(await readRequestJson(c.req.raw));
    if (!parsed.success) return c.json({ error: "invalid_request", issues: parsed.error.issues }, 400);
    return c.json(await previewHousekeeping(c.env.DB, c.get("operatorId"), c.req.param("id")!, parsed.data));
  }));
  app.get(
    "/cycles/:id",
    handle(async (c) =>
      c.json(
        await readCycle(c.env.DB, c.get("operatorId"), c.req.param("id")!),
      ),
    ),
  );
}
