import { activeOperator } from '../notifications/events';
import { visibleTeam } from '../roles/visibility-sql';

// Both participants must still be accountable and able to see both issues.
// HTTP mutations and scheduled delivery evaluate the same predicate in D1.
export const blockerPairs = `issue_dependencies d
  JOIN issues blocked ON blocked.id=d.blocked_issue_id
  JOIN issues blocker ON blocker.id=d.blocking_issue_id
  JOIN teams bt ON bt.id=blocked.team_id
  JOIN teams kt ON kt.id=blocker.team_id AND kt.workspace_id=bt.workspace_id
  JOIN workspace_settings ws ON ws.id=bt.workspace_id
  JOIN workflow_statuses bs ON bs.id=blocked.status_id
  JOIN workflow_statuses ks ON ks.id=blocker.status_id
  JOIN operators requester ON requester.id=blocked.assignee_operator_id AND requester.workspace_id=ws.id
  JOIN operators o ON o.id=blocker.assignee_operator_id AND o.workspace_id=ws.id`;

export const eligibleBlockerPair = `o.id<>requester.id
  AND o.role<>'viewer' AND requester.role<>'viewer'
  AND blocked.archived_at IS NULL AND blocker.archived_at IS NULL
  AND bt.archived_at IS NULL AND kt.archived_at IS NULL
  AND bs.category NOT IN ('completed','canceled','duplicate')
  AND ks.category NOT IN ('completed','canceled','duplicate')
  AND ${activeOperator('o')} AND ${activeOperator('requester')}
  AND ${visibleTeam('o', 'bt.id')} AND ${visibleTeam('o', 'kt.id')}
  AND ${visibleTeam('requester', 'bt.id')} AND ${visibleTeam('requester', 'kt.id')}`;

export const currentBlockerEta = `f.blocked_issue_id=blocked.id AND f.blocking_issue_id=blocker.id
  AND f.requester_id=requester.id AND f.recipient_id=o.id`;

export const pendingBlockerEtas = `FROM ${blockerPairs} JOIN blocker_eta_followups f ON ${currentBlockerEta}
  WHERE f.settled_at IS NULL AND ${eligibleBlockerPair}`;

export const etaNotMuted = `NOT EXISTS(SELECT 1 FROM issue_notification_mutes m WHERE m.issue_id=blocker.id AND m.operator_id=o.id)
  AND NOT EXISTS(SELECT 1 FROM notification_type_mutes m WHERE m.operator_id=o.id AND m.kind='reminder')`;
