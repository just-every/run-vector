import { visibleTeam } from "../roles/visibility-sql";
import { activeRecipient } from "../notifications/events";

export const updateSubjects = `
  SELECT 'project' kind,id,workspace_id,lead_operator_id recipient,
    (archived_at IS NULL AND lifecycle IN ('planned','active')) eligible
  FROM projects
  UNION ALL
  SELECT 'initiative',id,workspace_id,owner_operator_id,status IN ('planned','active')
  FROM initiatives`;

export const canWriteUpdate = (owner: string) =>
  `(o.role IN ('owner','admin') OR (o.role='member' AND o.id=${owner}))`;

// Scheduled runs have no request visibility CTE. Check the recipient with the
// same project rule (at least one visible issue, or an empty project for non-guests).
export const recipientCanUpdate = `o.role IN ('owner','admin','member') AND (
  u.kind='initiative' OR NOT EXISTS(SELECT 1 FROM issues i WHERE i.project_id=u.id)
  OR EXISTS(SELECT 1 FROM issues i WHERE i.project_id=u.id AND ${visibleTeam("o", "i.team_id")}))`;

/** A reminder remains an Inbox draft link while its recipient can still write the update. */
export const inboxUpdateVisible = (row: string, owner: string) => `EXISTS(
  SELECT 1 FROM operators o WHERE o.id=${row}.recipient_id AND o.workspace_id=${row}.workspace_id
    AND ${activeRecipient} AND o.suspended_at IS NULL AND ${canWriteUpdate(owner)}
)`;
