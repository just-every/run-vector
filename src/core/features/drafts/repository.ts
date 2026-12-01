import { emptyDraft } from './schema'

export type DraftScope = { workspaceId: string; operatorId: string }
type Slot = { key: string; issueId: string | null }
export const newIssueSlot: Slot = { key: 'new-issue', issueId: null }

export async function commentSlot(db: D1Database, identifier: string, scope: DraftScope): Promise<Slot | null> {
  const issue = await db.prepare(`SELECT i.id FROM issues i JOIN teams t ON t.id=i.team_id
    WHERE i.identifier=? AND t.workspace_id=?`).bind(identifier, scope.workspaceId).first<{ id: string }>()
  return issue && { key: issue.id, issueId: issue.id }
}

// Draft text takes the same visibility boundary as the issue or chosen team.
const visibleDraft = `(d.issue_id IS NULL OR i.id IS NOT NULL)
  AND (d.team_id IS NULL OR t.id IS NOT NULL)`
const selectDrafts = `FROM account_drafts d
  JOIN operators o ON o.id=d.operator_id AND o.workspace_id=d.workspace_id AND o.removed_at IS NULL
  LEFT JOIN issues i ON i.id=d.issue_id
  LEFT JOIN teams t ON t.id=d.team_id
  LEFT JOIN teams issue_team ON issue_team.id=i.team_id
  WHERE d.workspace_id=? AND d.operator_id=?`

export async function readDraft(db: D1Database, scope: DraftScope, slot: Slot) {
  const row = await db.prepare(`SELECT d.revision, d.cleared_revision AS clearedRevision,
    CASE WHEN ${visibleDraft} THEN d.payload_json END AS payload
    ${selectDrafts} AND d.slot=?`)
    .bind(scope.workspaceId, scope.operatorId, slot.key)
    .first<{ revision: string; clearedRevision: string | null; payload: string | null }>()
  if (!row) return emptyDraft
  const { revision, clearedRevision, payload } = row
  return { revision, clearedRevision, value: payload === null ? null : JSON.parse(payload) as unknown }
}

export async function listDrafts(db: D1Database, scope: DraftScope) {
  return (await db.prepare(`SELECT i.identifier, i.id AS issueId, COALESCE(issue_team.name,t.name) AS team,
    COALESCE(i.title, NULLIF(trim(json_extract(d.payload_json,'$.title')),''), 'Untitled issue') AS title,
    d.updated_at AS updatedAt,d.revision
    ${selectDrafts} AND d.payload_json IS NOT NULL AND ${visibleDraft}
    ORDER BY d.updated_at DESC,d.slot`).bind(scope.workspaceId, scope.operatorId).all()).results
}

export async function writeDraft(
  db: D1Database, scope: DraftScope, slot: Slot, expected: string | null, value: unknown, teamId: string | null,
) {
  const revision = crypto.randomUUID()
  const result = await db.prepare(`INSERT INTO account_drafts
    (workspace_id,operator_id,slot,issue_id,team_id,revision,payload_json,updated_at,cleared_revision)
    SELECT ?,?,?,?,?,?,?,?,? WHERE
      (? IS NULL OR EXISTS(SELECT 1 FROM issues i JOIN teams t ON t.id=i.team_id WHERE i.id=? AND t.workspace_id=?))
      AND (? IS NULL OR EXISTS(SELECT 1 FROM teams WHERE id=? AND workspace_id=?))
      AND (? IS NULL OR EXISTS(SELECT 1 FROM account_drafts WHERE workspace_id=? AND operator_id=? AND slot=? AND revision=?))
    ON CONFLICT(workspace_id,operator_id,slot) DO UPDATE SET
      team_id=excluded.team_id,revision=excluded.revision,payload_json=excluded.payload_json,updated_at=excluded.updated_at,
      cleared_revision=COALESCE(excluded.cleared_revision,account_drafts.cleared_revision)
    WHERE account_drafts.revision IS ?
    RETURNING revision,cleared_revision AS clearedRevision`)
    .bind(scope.workspaceId, scope.operatorId, slot.key, slot.issueId, teamId, revision,
      value === null ? null : JSON.stringify(value), new Date().toISOString(), value === null ? revision : null,
      slot.issueId, slot.issueId, scope.workspaceId, teamId, teamId, scope.workspaceId,
      expected, scope.workspaceId, scope.operatorId, slot.key, expected, expected)
    .first<{ revision: string; clearedRevision: string | null }>()
  return result ? { ...result, value } : null
}

/** The explicit composer submission clears its slot in the same D1 batch as the published record. */
export function clearSubmittedDraft(db: D1Database, operatorId: string, revision: string, issueId: string | null = null) {
  return db.prepare(`INSERT INTO account_drafts
    (workspace_id,operator_id,slot,issue_id,revision,updated_at,cleared_revision)
    SELECT workspace_id,id,?,?,?,?,? FROM operators WHERE id=? AND removed_at IS NULL
    ON CONFLICT(workspace_id,operator_id,slot) DO UPDATE SET team_id=NULL,payload_json=NULL,
      revision=excluded.revision,updated_at=excluded.updated_at,cleared_revision=excluded.cleared_revision`)
    .bind(issueId ?? newIssueSlot.key, issueId, revision, new Date().toISOString(), revision, operatorId)
}
