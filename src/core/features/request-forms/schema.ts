import { z } from 'zod';

export const requestFormId = z.string().regex(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
export const requestFormVersion = z.number().int().positive();
export const maxRequestFields = 20;
export const maxAnswerLength = 2000;

const fieldLabel = z.string().trim().min(1).max(100);
const fieldSchema = z.object({
  label: fieldLabel,
  helpText: z.string().trim().max(300),
  required: z.boolean(),
}).strict();
export const requestFormFieldsSchema = z.array(fieldSchema).max(maxRequestFields).refine(
  fields => new Set(fields.map(field => field.label.toLowerCase())).size === fields.length,
  'Use a unique label for each field.',
);

export const requestFormInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  helpText: z.string().trim().max(2000),
  descriptionTemplate: z.string().max(100000),
  fields: requestFormFieldsSchema,
  published: z.boolean(),
}).strict();

export const requestFormEditSchema = requestFormInputSchema.extend({ expectedVersion: requestFormVersion });
export const requestFormSchema = requestFormInputSchema.extend({
  id: requestFormId,
  teamId: requestFormId,
  version: requestFormVersion,
});
export const requestFormsSchema = z.array(requestFormSchema);

const answerSchema = z.object({
  label: fieldLabel,
  value: z.string().trim().max(maxAnswerLength),
}).strict();
export const requestFormSelectionSchema = z.object({
  id: requestFormId,
  version: requestFormVersion,
  answers: z.array(answerSchema).max(maxRequestFields),
}).strict();

export const intakeFormDraftSchema = z.object({
  form: requestFormSchema,
  answers: z.array(answerSchema.extend({ value: z.string().max(maxAnswerLength) })).max(maxRequestFields),
  descriptionEdited: z.boolean(),
});

export const submittedFormSchema = z.object({
  id: requestFormId,
  version: requestFormVersion,
  name: z.string(),
  answers: z.array(answerSchema),
});
export type RequestFormInput = z.infer<typeof requestFormInputSchema>;
export type RequestForm = z.infer<typeof requestFormSchema>;
export type RequestFormSelection = z.infer<typeof requestFormSelectionSchema>;
export type SubmittedForm = z.infer<typeof submittedFormSchema>;
export type IntakeFormDraft = z.infer<typeof intakeFormDraftSchema>;
