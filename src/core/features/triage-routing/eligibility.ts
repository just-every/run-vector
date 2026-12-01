import { activeRecipient } from '../notifications/events';
import { visibleTeam } from '../roles/visibility-sql';

// These predicates expect the destination as t and the assignee as o.
export const activeRoutingTeam = "t.archived_at IS NULL AND EXISTS(SELECT 1 FROM workflow_statuses s WHERE s.team_id=t.id AND s.category='intake')";
export const eligibleRoutingAssignee = `o.workspace_id=t.workspace_id AND ${activeRecipient}
  AND o.role IN('owner','admin','member') AND ${visibleTeam('o', 't.id')}`;
