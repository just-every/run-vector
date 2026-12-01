import { visibleTeam } from "../roles/visibility-sql";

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

export const inboxUpdateVisible = (row: string) => `(
  (${row}.subject_kind='project' AND EXISTS(
    SELECT 1 FROM projects p WHERE p.id=${row}.subject_id AND p.workspace_id=${row}.workspace_id))
  OR (${row}.subject_kind='initiative' AND EXISTS(
    SELECT 1 FROM initiatives n JOIN operators o ON o.workspace_id=n.workspace_id
    WHERE n.id=${row}.subject_id AND n.workspace_id=${row}.workspace_id
      AND o.id=${row}.recipient_id AND o.removed_at IS NULL AND o.role<>'guest'))
)`;
