import { z } from 'zod';

export const projectUpdateStatus = z.enum(['on-track', 'at-risk', 'off-track']);
export const projectUpdateStatusLabels = {
  'on-track': 'On track',
  'at-risk': 'At risk',
  'off-track': 'Off track',
};
export const projectUpdateInput = z.strictObject({
  requestId: z.uuid(),
  status: projectUpdateStatus,
  body: z.string().trim().min(1).max(10000),
});
export const projectUpdateReceipt = z.object({
  id: z.string(),
  status: projectUpdateStatus,
  body: z.string(),
  targetDate: z.string().nullable(),
  createdAt: z.string(),
  author: z.string().nullable(),
});
export type ProjectUpdate = z.infer<typeof projectUpdateReceipt>;
