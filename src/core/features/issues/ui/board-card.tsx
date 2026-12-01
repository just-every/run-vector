import { useState } from "react";
import { useHydrated } from "../../../app/initial-resources";
import { ApiError, fetchJson } from "../../../app/api-client";
import type { WorkspaceOptions } from "../../../shared/workspace-options";
import { ManualOrderControls } from "../../manual-order/ui/controls";
import { issueDetailSchema, type IssueDetailData } from "./data";
import type { IssueRow } from "./issue-selection";

export const ordinaryCategories = new Set([
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
]);

type MoveFields = { statusId?: string; assigneeOperatorId?: string | null };
export const boardDragType = "text/x-vector-status";
export type BoardDrag = {
  identifier: string;
  statusId: string;
  assigneeId: string | null;
  change: (fields: MoveFields) => Promise<void>;
};
export type BoardMoveReceipt = (
  updated: IssueDetailData,
  field: "status" | "assignee" | "both",
  rejected?: boolean,
) => void;

export function BoardCard({
  row,
  statuses,
  assignees,
  canEdit,
  onOpen,
  onRefresh,
  onNotice,
  onMoved,
  onDrag,
}: {
  onDrag: (source: BoardDrag | null) => void;
  onMoved: BoardMoveReceipt;
  row: IssueRow;
  statuses: WorkspaceOptions["statuses"];
  assignees?: WorkspaceOptions["operators"];
  canEdit: boolean;
  onOpen: (id: string) => void;
  onRefresh: () => void;
  onNotice: (identifier: string, message: string | null) => void;
}) {
  const hydrated = useHydrated();
  const [receipt, setReceipt] = useState<IssueDetailData | null>(null),
    [busy, setBusy] = useState(false);
  const current = receipt && receipt.version > row.version ? receipt : row;
  const assigneeId = current.assignee?.id ?? null;
  async function change(fields: MoveFields) {
    const field = fields.assigneeOperatorId === undefined ? "status"
      : fields.statusId === undefined ? "assignee" : "both";
    setBusy(true);
    onNotice(row.identifier, null);
    try {
      const updated = await fetchJson(
        `/api/issues/${row.identifier}`,
        issueDetailSchema,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ expectedVersion: current.version, ...fields }),
        },
      );
      setReceipt(updated);
      onMoved(updated, field);
    } catch (error) {
      const body =
        error instanceof ApiError &&
        typeof error.body === "object" &&
        error.body !== null
          ? (error.body as { error?: unknown; issue?: unknown })
          : null;
      if (
        error instanceof ApiError &&
        error.status === 409 &&
        body?.error === "stale_version"
      ) {
        const parsed = issueDetailSchema.safeParse(body.issue);
        const assignee = parsed.success && assignees
          ? ` Current server assignee is ${parsed.data.assignee?.name ?? "Unassigned"}.`
          : "";
        onNotice(
          row.identifier,
          `This issue changed elsewhere. The requested move was not applied.${parsed.success ? ` Current server status is ${parsed.data.status.name}.` : ""}${assignee} The board is refreshed from the server. Open this issue to review it, or try moving it again.`,
        );
        if (parsed.success) {
          setReceipt(parsed.data);
          onMoved(parsed.data, field, true);
        } else onRefresh();
      } else
        onNotice(
          row.identifier,
          error instanceof Error
            ? error.message
            : "The issue could not be moved.",
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <article
      className="board-card"
      draggable={hydrated && !busy && canEdit && ordinaryCategories.has(current.status.category)}
      onDragStart={(event) => {
        if (!hydrated || busy || !canEdit || !ordinaryCategories.has(current.status.category) ||
            (event.target as HTMLElement).closest(".manual-order-controls")) return;
        event.dataTransfer.setData(boardDragType, row.identifier);
        event.dataTransfer.effectAllowed = "move";
        onDrag({ identifier: row.identifier, statusId: current.status.id, assigneeId, change });
      }}
      onDragEnd={() => onDrag(null)}
    >
      <button
        disabled={!hydrated}
        className="board-card-open"
        id={`issue-row-${row.identifier}`}
        onClick={() => onOpen(row.identifier)}
      >
        <small>{row.identifier}</small>
        <strong>{current.title}</strong>
        {row.checklist && row.checklist.total > 0 && <small aria-label="Checklist progress">{row.checklist.completed}/{row.checklist.total}</small>}
      </button>
      <p>
        {current.priority === "none" ? "No priority" : current.priority} ·{" "}
        {current.assignee?.name ?? "Unassigned"}
      </p>
      {(current.startDate||current.dueDate)&&<p>{current.startDate?`Starts ${current.startDate}`:""}{current.startDate&&current.dueDate?" · ":""}{current.dueDate?`Due ${current.dueDate}`:""}</p>}
      {row.blocked && <span className="issue-blocked">Blocked</span>}
      <div className="issue-labels">
        {row.labels.map((label) => (
          <span key={label.id}>{label.name}</span>
        ))}
      </div>
      <ManualOrderControls issue={row} />
      {ordinaryCategories.has(current.status.category) ? (
        canEdit && (
          <details className="board-card-status">
            <summary aria-label={`Move ${row.identifier}`}>Move</summary>
            <label>
              Status
              <select
                data-status-identifier={row.identifier}
                aria-label={`Status for ${row.identifier}`}
                disabled={!hydrated || busy}
                value={current.status.id}
                onChange={(event) => void change({ statusId: event.target.value })}
              >
                {statuses.filter((status) => ordinaryCategories.has(status.category)).map((status) => (
                  <option key={status.id} value={status.id}>{status.name}</option>
                ))}
              </select>
            </label>
            {assignees && (
              <label>
                Assignee
                <select
                  data-assignee-identifier={row.identifier}
                  aria-label={`Assignee for ${row.identifier}`}
                  disabled={!hydrated || busy}
                  value={assigneeId ?? ""}
                  onChange={(event) => void change({ assigneeOperatorId: event.target.value || null })}
                >
                  <option value="">Unassigned</option>
                  {assignees.map((assignee) => (
                    <option key={assignee.id} value={assignee.id}>{assignee.name}</option>
                  ))}
                  {current.assignee && !assignees.some((assignee) => assignee.id === assigneeId) && (
                    <option value={current.assignee.id} disabled>{current.assignee.name}</option>
                  )}
                </select>
              </label>
            )}
          </details>
        )
      ) : (
        <>
          <p>{current.status.name} requires a decision.</p>
          <button
            disabled={!hydrated}
            data-decision-identifier={row.identifier}
            aria-label={`Review decision for ${row.identifier}`}
            onClick={() => onOpen(row.identifier)}
          >
            Review {current.status.category === "intake" ? "intake" : "duplicate"} decision
          </button>
        </>
      )}
    </article>
  );
}
