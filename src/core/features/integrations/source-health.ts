import { IntegrationError } from './errors';
import { sourceCredentialPredicate } from './source-admission';
import type { SourceAdmission } from './source-storage';

const failureAdvice = new Map([
  ['body_required', 'Send a report body with the request.'],
  ['integration_body_limit', 'Reduce the request body to 256 KiB or less.'],
  ['unsupported_source_content_type', 'Use JSON, URL-encoded form fields or plain text.'],
  ['invalid_source_event', 'Set the signed webhook event to signal.revision.'],
  ['invalid_source_body', 'Send a valid report in the format shown in this source’s setup. For signed reports, use the configured team ID.'],
  ['source_identity_conflict', 'Use a new update ID when the report changes.'],
  ['source_issue_deleted', 'The original issue was deleted. Use a new report ID for a new issue.'],
  ['source_team_archived', 'Restore the intake team or register a source for an active team.'],
  ['source_team_unavailable', 'Check that the intake team is active and has an Intake status.'],
  ['source_rate_limited', 'Reduce the delivery rate and retry after a minute.'],
  ['source_durability_unavailable', 'Vector could not store the report. Retry with the same report and update IDs.'],
  ['integration_unavailable', 'Vector could not process the report. Retry with the same report and update IDs.'],
]);

export function sourceFailureAdvice(code: string | null) {
  return code === null ? null : failureAdvice.get(code) ?? null;
}

export async function trackSourceFailures<T>(db: D1Database, admission: SourceAdmission, receive: () => Promise<T>) {
  try {
    return await receive();
  } catch (error) {
    const code = error instanceof IntegrationError ? error.code : 'integration_unavailable';
    if (failureAdvice.has(code)) {
      // Recheck credential custody in the write itself. An archived team can
      // still explain a failure to its source's workspace administrators.
      const credential = sourceCredentialPredicate(admission);
      await db.prepare(`UPDATE vector_integration_sources
        SET authenticated_failure_count=authenticated_failure_count+1,latest_failure_code=?
        WHERE id=? AND workspace_id=? AND ${credential.sql}`)
        .bind(code, admission.source.id, admission.source.workspace_id, ...credential.values).run();
    }
    throw error;
  }
}
