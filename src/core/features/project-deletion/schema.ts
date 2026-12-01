import { z } from 'zod';
import { administrationId } from '../administration/schema';

export const projectUndoLifetime = 10_000;
export const projectDeletionVersion = z.object({ deletionId: administrationId }).strict();
export const projectRetentionSchema = z.object({ days: z.number().int().min(7).max(90) }).strict();
export const deletedProjectsSchema = z.object({
  days: projectRetentionSchema.shape.days,
  projects: z.array(z.object({
    id: administrationId,
    deletionId: administrationId,
    name: z.string(),
    deletedBy: z.string().nullable(),
    deletedAt: z.string(),
    purgeAt: z.string(),
  })),
});
export const projectUndoReceiptSchema = z.object({
  projectId: administrationId,
  deletionId: administrationId,
  expiresAt: z.number(),
});
