import { z } from 'zod';

const id = z.string().length(26);
const weekday = z.number().int().min(0).max(6);
export const cadenceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('daily') }).strict(),
  z.object({ kind: z.literal('weekdays') }).strict(),
  z.object({ kind: z.literal('weekly'), weekday, interval: z.number().int().min(1).max(52) }).strict(),
  z.object({ kind: z.literal('monthly_date'), day: z.number().int().min(1).max(31) }).strict(),
  z.object({ kind: z.literal('monthly_weekday'), weekday, ordinal: z.union([
    z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(-1),
  ]) }).strict(),
]);

export const seriesInput = z.object({
  name: z.string().trim().min(1).max(120),
  templateId: id,
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  cadence: cadenceSchema,
  projectId: id.nullable(),
  assigneeOperatorId: id.nullable(),
  dueOffsetDays: z.number().int().min(0).max(365).nullable(),
  skipWhileOpen: z.boolean(),
}).strict();
export const editSeries = seriesInput.extend({ expectedVersion: z.number().int().positive() });
export const seriesAction = z.object({
  expectedVersion: z.number().int().positive(),
  action: z.enum(['pause','resume','end']),
}).strict();
export const seriesRecord = seriesInput.extend({
  id,
  version: z.number().int().positive(),
  state: z.enum(['active','paused','ended']),
  restoreHeld: z.boolean(),
  projectUnavailable: z.boolean(),
  lastSlot: z.string().nullable(),
  failedSlot: z.string().nullable(),
  lastOutcome: z.enum(['created','skipped_open','blocked']).nullable(),
});
export const seriesList = z.object({ timezone: z.string(), series: z.array(seriesRecord) });
export type SeriesInput = z.infer<typeof seriesInput>;
export type SeriesRecord = z.infer<typeof seriesRecord>;
