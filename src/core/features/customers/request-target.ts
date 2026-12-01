import { IntegrationError } from '../integrations/errors'
import type { WorkTarget } from './request-schema'

// The native API database shadows issues, teams and projects with the reader's
// current visibility. Include the workspace even inside that projection.
export function targetAdmission(workspace: string, target: WorkTarget) {
  const sql = target.kind === 'issue'
    ? 'EXISTS (SELECT 1 FROM issues i JOIN teams t ON t.id=i.team_id WHERE t.workspace_id=? AND i.id=?)'
    : 'EXISTS (SELECT 1 FROM projects p WHERE p.workspace_id=? AND p.id=?)'
  return { sql, values: [workspace, target.id] }
}

export function issueAndProject(target: WorkTarget) {
  return target.kind === 'issue' ? [target.id, null] as const : [null, target.id] as const
}

// Used for rows whose issue/project association already belongs to the workspace.
export const visibleRequestTarget = '(r.issue_id IN (SELECT id FROM issues) OR r.project_id IN (SELECT id FROM projects))'

// Customer directory access for Viewers derives from their visible work.
export const viewerReading = "(SELECT role FROM __vector_reader) = 'viewer'"
export const visibleCustomer = `(NOT (${viewerReading}) OR EXISTS (
  SELECT 1 FROM customer_requests r WHERE r.workspace_id=c.workspace_id AND r.customer_id=c.id
    AND ${visibleRequestTarget}
))`

export const requestUnavailable = () =>
  new IntegrationError(404, 'not_found', 'The customer, request or work item is unavailable.')
