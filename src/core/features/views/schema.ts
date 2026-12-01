import { z } from "zod";
import { issueListQuerySchema } from "../issues/list-schema";
import { projectViewQuery } from "../projects/portfolio-query";

export const viewIdSchema = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const name = z.string().trim().min(1).max(120);
const layout = z.enum(["list", "board"]);
const viewMetadata = z.object({
  id: viewIdSchema,
  name: z.string().min(1),
  ownerOperatorId: viewIdSchema,
  isShared: z.boolean(),
});
const issueControls = z.object({
  surface: z.literal("issues").optional(),
  layout,
  query: issueListQuerySchema,
});
const projectControls = z.object({
  surface: z.literal("projects"),
  layout: z.literal("list"),
  query: projectViewQuery,
});
export const savedViewSchema = z.union([
  viewMetadata.extend(issueControls.shape),
  viewMetadata.extend(projectControls.shape),
]);
export type SavedView = z.output<typeof savedViewSchema>;
export type ProjectSavedView = Extract<SavedView, { surface: "projects" }>;
const createMetadata = { name, isShared: z.boolean().default(false) };
export const createViewSchema = z.union([
  z.strictObject({ ...createMetadata, ...issueControls.shape, layout: layout.default("list") }),
  z.strictObject({ ...createMetadata, ...projectControls.shape, layout: projectControls.shape.layout.default("list") }),
]);
export const updateViewSchema = z
  .object({
    name: name.optional(),
    isShared: z.boolean().optional(),
    layout: layout.optional(),
    query: z.json().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);
export const duplicateViewSchema = z.object({ name }).strict();
export const preferenceSurfaceSchema = z.enum([
  "issues",
  "board",
  "current",
  "my-work",
  "projects",
]);
export type PreferenceSurface = z.output<typeof preferenceSurfaceSchema>;
export const preferenceSchema = z.object({
  surface: preferenceSurfaceSchema,
  filters: z.record(z.string(), z.json()),
  sort: z.string(),
  grouping: z.string(),
});
export type ListPreference = z.output<typeof preferenceSchema>;
export const preferenceInputSchema = z
  .object({
    filters: z.record(z.string(), z.json()),
    sort: z.string().optional(),
    grouping: z.string().optional(),
  })
  .strict();
