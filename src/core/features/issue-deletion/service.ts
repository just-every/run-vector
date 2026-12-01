import { captureDailyReports } from "../project-report/capture";
import { createUlid } from "../../shared/ids";
import { sourceErasure } from "./source-erasure";
import { eraseD1ImportTarget } from "../../../../vendor/base/import-kit/src/d1/index";
import {
  mutationDatabase,
  isMutationAccessError,
} from "../auth/mutation-database";
import { requireIssueAccess, IssueAccessError } from "../issues/access";
import { wireDatabase } from "../data/import/wire";
import { importContext, type ImportActor } from "../data/import/authority";
import { deletionTargets } from "./target";
import { deletionStatements } from "./statements";
import { recoverySubject } from "./recovery-sql";
import type { ErasureOperation } from "./postcondition";
import type { D1ImportContext } from "../../../../vendor/base/import-kit/src/d1/index";
export class DeletionConflict extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly version?: number,
  ) {
    super(message);
  }
}
export async function canonicalGuard(db: D1Database, id: string, disclose = true) {
  const duplicates = (
    await db
      .prepare(
        "SELECT i.identifier FROM main.issue_duplicates d LEFT JOIN issues i ON i.id=d.issue_id WHERE d.canonical_issue_id=? ORDER BY i.identifier",
      )
      .bind(id)
      .all<{ identifier: string | null }>()
  ).results;
  if (duplicates.length)
    throw new DeletionConflict(
      "canonical_has_duplicates",
      disclose && duplicates.every(d => d.identifier !== null)
        ? "This canonical issue still has duplicates: " + duplicates.map((d) => d.identifier).join(", ") + ". Repoint or undo them before deleting."
        : "Repoint or undo the duplicates before deleting this issue.",
    );
}
/** Permanent erasure requires the native leadership door. */
export async function deleteIssue(
  source: D1Database,
  identifier: string,
  actor: ImportActor,
  expectedVersion: number,
  fromTrash = false,
) {
  const db = mutationDatabase(source, actor.id, actor.fence),
    issue = await requireDeletionTarget(db, identifier, actor.id, fromTrash);
  if (issue.version !== expectedVersion)
    throw new DeletionConflict(
      "stale_version",
      "The issue changed. Review its current version before deleting.",
      issue.version,
    );
  const trash = await db.prepare("SELECT action_id FROM recently_deleted_issues WHERE issue_id=?")
    .bind(issue.id).first<string>("action_id");
  if (fromTrash !== Boolean(trash)) throw new IssueAccessError("not_found", "Issue is unavailable.", 404);
  await canonicalGuard(db, issue.id, !fromTrash);
  const context = importContext(db, actor, "vector-deletion", "native-v1");
  const at = new Date().toISOString(),
    operationId = createUlid(new Date(at));
  // Close every due workspace day before erasure removes the source status rows.
  // This also covers a deletion between midnight and the first cron tick.
  await captureDailyReports({ DB: db },new Date(at),actor.workspace);
  try {
    await eraseIssue(db, context, {
      ...issue, workspace: actor.workspace, actor: actor.id, at, operationId,
      trash: trash ? { actionId: trash } : undefined,
    }, expectedVersion);
  } catch (error) {
    if (isMutationAccessError(error) || error instanceof IssueAccessError)
      throw error;
    const current = await requireDeletionTarget(db, identifier, actor.id, fromTrash);
    if (current.version !== expectedVersion)
      throw new DeletionConflict(
        "stale_version",
        "The issue changed. Review its current version before deleting.",
        current.version,
      );
    await canonicalGuard(db, current.id, !fromTrash);
    if (
      error instanceof Error &&
      /IMPORT_ERASURE|IMPORT_ATOMIC_GUARD|REQUEST_LIMIT|ASSERTION|constraint.*ik_d1_assertions/i.test(
        error.message,
      )
    )
      throw new DeletionConflict(
        "erasure_conflict",
        "Retained import or issue data changed or requires privacy review. Refresh before deleting.",
      );
    throw error;
  }
  return issue.id;
}

async function requireDeletionTarget(db: D1Database, identifier: string, actor: string, fromTrash: boolean) {
  if (!fromTrash) return requireIssueAccess(db, identifier, actor);
  const issue = await db.prepare(`SELECT i.id,i.identifier,i.version ${recoverySubject}
    AND i.identifier=? AND deleted.issue_id IS NOT NULL`)
    .bind(actor, identifier).first<{ id: string; identifier: string; version: number }>();
  if (!issue) throw new IssueAccessError("not_found", "Deleted issue is unavailable.", 404);
  return issue;
}

async function eraseIssue(db: D1Database, context: D1ImportContext, operation: ErasureOperation, version: number) {
  context.storage.targets = deletionTargets(operation);
  context.originalErasurePolicy = "withdraw-affected-artifacts";
  const writes = deletionStatements(operation, version);
  writes.splice(1, 0, ...(await sourceErasure(db, operation.id)));
  await eraseD1ImportTarget("issue", operation.id, writes, context);
}

export async function purgeExpiredIssue(db: D1Database, issue: {
  id: string; identifier: string; workspace: string; actor: string; actionId: string; version: number;
}, at: string) {
  const operationId = 'retention:' + issue.actionId;
  const operation = { ...issue, at, operationId, trash: { actionId: issue.actionId, expiredAt: at } };
  const context: D1ImportContext = {
    destination: issue.workspace, namespace: 'vector-deletion', mappingVersion: 'native-v1',
    batchSize: 1000, maxBatches: 1,
    storage: { database: wireDatabase(db), targets: deletionTargets(operation) },
    authorization: {
      principalId: issue.actor,
      predicate: (_action, destination) => ({
        sql: `?=? AND NOT EXISTS(SELECT 1 FROM vector_restore_status WHERE effects_held=1)
          AND NOT EXISTS(SELECT 1 FROM vector_http_restore)
          AND (EXISTS(SELECT 1 FROM recently_deleted_issues d JOIN issues i ON i.id=d.issue_id
            JOIN teams t ON t.id=i.team_id WHERE d.action_id=? AND d.issue_id=? AND t.workspace_id=? AND d.purge_at<=?)
          OR EXISTS(SELECT 1 FROM audit_records WHERE id=? AND workspace_id=? AND subject_id=? AND action='issue.purged'))`,
        params: [destination, issue.workspace, issue.actionId, issue.id, issue.workspace, at, operationId, issue.workspace, issue.id],
      }),
    },
  };
  await eraseIssue(db, context, operation, issue.version);
}
