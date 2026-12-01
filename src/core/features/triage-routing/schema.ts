import { z } from 'zod';

export const routingPriorities = ['none', 'urgent', 'high', 'medium', 'low'] as const;
export const routingRuleLimit = 50;
const nativeId = z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
export const routingScope = z.union([z.literal('workspace'), nativeId]);
const sourceId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/);
const rule = z.object({
  id: z.uuid(),
  name: z.string().trim().min(1).max(120),
  match: z.enum(['source', 'text']),
  value: z.string().trim().min(1).max(200),
  teamId: nativeId,
  assigneeId: nativeId.nullable(),
  priority: z.enum(routingPriorities),
}).strict().refine(rule => rule.match === 'text' || sourceId.safeParse(rule.value).success);
const rules = z.array(rule).max(routingRuleLimit)
  .refine(items => new Set(items.map(item => item.id)).size === items.length);
export const routingUpdate = z.object({
  version: z.number().int().nonnegative(),
  rules,
}).strict();
const option = z.object({ id: nativeId, name: z.string() });
export const routingView = routingUpdate.extend({
  teams: z.array(option),
  assignees: z.array(option),
  sources: z.array(z.object({ id: sourceId, name: z.string(), team: z.string() })),
});
export type RoutingRule = z.infer<typeof rule>;
export type RoutingView = z.infer<typeof routingView>;
