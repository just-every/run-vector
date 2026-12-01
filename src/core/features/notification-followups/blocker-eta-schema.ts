import { z } from 'zod';

export const blockerEtaRequest = 'blocker-eta-request:';
export const blockerEtaReminder = 'blocker-eta-reminder:';

export const blockerEtaListSchema = z.object({
  blockers: z.array(z.object({
    identifier: z.string(),
    id: z.string().nullable(),
    promisedDate: z.iso.date().nullable(),
    settledAt: z.iso.datetime().nullable(),
  })),
});
export type BlockerEtaList = z.output<typeof blockerEtaListSchema>;

export const blockerEtaReplySchema = z.object({ promisedDate: z.iso.date() }).strict();
export const blockerEtaInboxSchema = z.object({
  blockedIdentifier: z.string(),
  timezone: z.string(),
  promisedDate: z.iso.date().nullable(),
});
export type BlockerEtaInbox = z.output<typeof blockerEtaInboxSchema>;
