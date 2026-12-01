import { z } from "zod";

const updateStatus = z.enum(["on-track", "at-risk", "off-track"]);
export const projectUpdateLabels = {
  "on-track": "On track",
  "at-risk": "At risk",
  "off-track": "Off track",
};
export const projectHealthLabels = {
  blocked: "Blocked",
  "at-risk": "At risk",
  "on-track": "On track",
  unknown: "Unknown",
  none: "Not assessed",
};
export const projectUpdateBodyLimit = 20_000;
export const projectUpdateSummary = z.object({
  id: z.string(),
  author: z.string(),
  status: updateStatus,
  createdAt: z.iso.datetime(),
});
export const projectUpdateRecord = projectUpdateSummary.extend({ body: z.string() });
const draftAudience = z.string().max(32_000);
export const projectUpdateDraft = z.object({
  audience: draftAudience,
  body: z.string(),
});
export const projectUpdateInput = z.object({
  requestId: z.uuid(),
  audience: draftAudience,
  status: updateStatus,
  body: z.string().trim().min(1).max(projectUpdateBodyLimit),
}).strict();
export type ProjectUpdate = z.infer<typeof projectUpdateRecord>;
export type ProjectUpdateInput = z.infer<typeof projectUpdateInput>;
