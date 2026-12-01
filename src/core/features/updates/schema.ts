import { z } from "zod";

export const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
export const updateStatus = z.enum(["on-track", "at-risk", "off-track"]);
export const updateStatusNames = {
  "on-track": "On track",
  "at-risk": "At risk",
  "off-track": "Off track",
};
export const scheduleInput = z.object({
  cadence: z.enum(["weekly", "fortnightly"]),
  weekday: z.number().int().min(1).max(5),
}).strict().nullable();
export const postUpdateInput = z.object({
  status: updateStatus,
  body: z.string().trim().min(1).max(100_000),
}).strict();
export const updatesPanelSchema = z.object({
  schedule: scheduleInput,
  missedSince: z.iso.date().nullable(),
  time: z.string(),
  timezone: z.string(),
  canWrite: z.boolean(),
  draft: postUpdateInput.nullable(),
  updates: z.array(postUpdateInput.extend({
    id: z.string(),
    createdAt: z.string(),
    author: z.string(),
  })),
});
export type UpdateSchedule = NonNullable<z.infer<typeof scheduleInput>>;
export type UpdateInput = z.infer<typeof postUpdateInput>;
export type UpdatesPanelData = z.infer<typeof updatesPanelSchema>;
export type UpdateKind = "project" | "initiative";

export const updatesPath = (kind: UpdateKind, id: string) =>
  `/api/${kind === "project" ? "projects" : "initiatives"}/${id}/updates`;

export const updateDraftHref = (kind: UpdateKind, id: string) =>
  `/app/${kind === "project" ? "projects" : "initiatives"}/${id}?draft=update#updates`;
