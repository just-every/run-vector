import { z } from 'zod';
import { ruleInput } from '../schema';

const choice = z.object({ id: z.string(), name: z.string() });
const priority = ruleInput.shape.priority;
const changes = z.array(z.object({ field: z.literal('priority'), from: priority, to: priority }));
const savedRule = z.object({
  id: z.string(),
  name: z.string(),
  version: z.number(),
  enabled: z.number(),
  label_id: z.string(),
  priority,
  destination_id: z.string().nullable(),
  destinationUnavailable: z.boolean(),
  monthly_budget: z.number(),
  used: z.number().nullable(),
  restoreHeld: z.number(),
  failure: z.string().nullable(),
});
export const settings = z.object({
  rules: z.array(savedRule),
  labels: z.array(choice),
  destinations: z.array(choice),
});
export type SavedRule = z.infer<typeof savedRule>;
export type Choices = Pick<z.infer<typeof settings>, 'labels' | 'destinations'>;
export const previewResult = z.object({
  matches: z.array(z.object({ id: z.string(), identifier: z.string(), title: z.string(), changes })),
});
export const saved = z.object({ id: z.string(), version: z.number() });
export const runLog = z.object({
  runs: z.array(
    z.object({
      id: z.string(),
      identifier: z.string(),
      title: z.string(),
      state: z.string(),
      reason: z.string().nullable(),
      created_at: z.string(),
      changes,
    }),
  ),
});
export function priorityName(value: string) {
  return value === 'none' ? 'No priority' : value[0]!.toUpperCase() + value.slice(1);
}
export function describeChanges(list: z.infer<typeof changes>) {
  return (
    list.map((change) => priorityName(change.from) + ' → ' + priorityName(change.to)).join(', ') ||
    'No priority change'
  );
}
