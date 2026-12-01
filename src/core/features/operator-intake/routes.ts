import { requireIssueProjection } from "../issues/projection-access";
import { IssueAccessError } from "../issues/access";
import { z } from "zod";
import { AuthorityChangedError, isMutationAccessError, RestoreReservationError, VisibilityChangedError } from "../auth/mutation-database";
import type { Context } from "hono";
import type { AppEnvironment } from "../../app/bindings";
import { readRequestJson } from "../../app/input";
import { IssueMutationError } from "../issues/errors";
import { getIssueDetail } from "../issues/service";
import { operatorIntakeInputSchema } from "./input";
import { createOperatorIntake } from "./repository";
import { resolveSubmission } from "../request-forms/repository";
import { requestFormSelectionSchema } from "../request-forms/schema";
import { SettingsError } from "../settings/repository";

const nativeIntakeSchema = operatorIntakeInputSchema.extend({
  description: z.string().max(100000).optional(),
  requestForm: requestFormSelectionSchema.optional(),
});

export async function createOperatorIntakeRoute(
  context: Context<AppEnvironment>,
) {
  const parsed = nativeIntakeSchema.safeParse(
    await readRequestJson(context.req.raw),
  );
  if (!parsed.success)
    return context.json(
      { error: "invalid_request", issues: parsed.error.issues },
      400,
    );
  try {
    const { requestForm, description, ...input } = parsed.data;
    const form = requestForm && await resolveSubmission(context.env.DB, input.teamId, requestForm);
    const result = await createOperatorIntake(
      context.env.DB,
      context.get("operatorId"),
      { ...input, description: description ?? form?.descriptionTemplate ?? "" },
      undefined,
      undefined,
      form?.receipt,
    );
    const issue = await getIssueDetail(
      context.env.DB,
      result.identifier,
      new Date(),
    );
    if (!issue) throw new Error("Committed intake could not be read.");
    await requireIssueProjection(context, result.identifier);
    return context.json(issue, 201);
  } catch (error) {
    if (isMutationAccessError(error) || error instanceof AuthorityChangedError ||
        error instanceof VisibilityChangedError || error instanceof RestoreReservationError) throw error;
    if (error instanceof SettingsError)
      return context.json({ error: error.code, message: error.message }, error.status);
    if (error instanceof IssueAccessError) return context.json({error:error.code,message:error.message},error.status);
    if (error instanceof IssueMutationError)
      return context.json(
        { error: "invalid_request", message: error.message },
        error.code === "invalid_transition" ? 409 : 400,
      );
    console.error("Operator intake persistence failed", error);
    return context.json(
      {
        error: "intake_unavailable",
        message:
          "Intake could not be confirmed. Refresh the workspace before trying again.",
      },
      503,
    );
  }
}
