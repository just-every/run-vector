import type { Hono } from "hono";
import { z } from "zod";
import type { AppEnvironment } from "../../app/bindings";
import { readRequestJson } from "../../app/input";
import { IntegrationError } from "../integrations/errors";
import { postStatusUpdate, readUpdatesPanel, saveUpdateSchedule } from "./panel";
import { postUpdateInput, scheduleInput } from "./schema";

const id = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
function parse<T>(schema: z.ZodType<T>, input: unknown) {
  const result = schema.safeParse(input);
  if (!result.success) throw new IntegrationError(400, "invalid_update_input");
  return result.data;
}

export function addUpdateRoutes(app: Hono<AppEnvironment>) {
  for (const [kind, resource] of [["project", "projects"], ["initiative", "initiatives"]] as const) {
    const path = `/${resource}/:id/updates`;
    app.get(path, async c => {
      parse(z.object({}).strict(), c.req.query());
      return c.json(await readUpdatesPanel(c.env.DB, c.get("operatorId"), kind, parse(id, c.req.param("id"))));
    });
    app.put(path + "/schedule", async c => c.json(await saveUpdateSchedule(
      c.env.DB, c.get("operatorId"), kind, parse(id, c.req.param("id")),
      parse(scheduleInput, await readRequestJson(c.req.raw)),
    )));
    app.post(path, async c => c.json(await postStatusUpdate(
      c.env.DB, c.get("operatorId"), kind, parse(id, c.req.param("id")),
      parse(postUpdateInput, await readRequestJson(c.req.raw)),
    ), 201));
  }
}
