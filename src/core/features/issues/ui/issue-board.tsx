import "./board-actions.css";
import { useHydrated } from "../../../app/initial-resources";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import type { WorkspaceOptions } from "../../../shared/workspace-options";
import type { IssueRow } from "./issue-selection";
import type { IssueListData } from "../list-schema";
import {
  BoardCard,
  ordinaryCategories,
  type BoardDrag,
  type BoardMoveReceipt,
} from "./board-card";

export type BoardMove = {
  identifier: string;
  status: string;
  statusName: string;
  assigneeName: string;
  field: "status" | "assignee" | "both";
  version: number;
  revision: string;
  rejected: boolean;
};

type Lane = {
  id: string | null;
  name: string;
  assignable: boolean;
  rows: IssueRow[];
};

function assigneeLanes(rows: IssueRow[], operators: WorkspaceOptions["operators"]) {
  const unassigned: Lane = { id: null, name: "Unassigned", assignable: true, rows: [] };
  const lanes = new Map<string, Lane>(operators.map((operator) => [
    operator.id, { ...operator, assignable: true, rows: [] },
  ]));
  for (const row of rows) {
    if (!row.assignee) {
      unassigned.rows.push(row);
      continue;
    }
    let lane = lanes.get(row.assignee.id);
    if (!lane) {
      lane = { ...row.assignee, assignable: false, rows: [] };
      lanes.set(row.assignee.id, lane);
    }
    lane.rows.push(row);
  }
  return [unassigned, ...lanes.values()];
}

export function IssueBoard({
  rows,
  statusCounts,
  team,
  options,
  onOpen,
  onRefresh,
  move,
  onMoved,
  onFocused,
  revision,
  refreshing,
  column,
  setColumn,
  groupByAssignee,
  notices,
  onBoardNotice,
}: {
  move: BoardMove | null;
  revision: string;
  refreshing: boolean;
  column: string;
  setColumn: (column: string) => void;
  groupByAssignee: boolean;
  notices: Map<string, string>;
  onBoardNotice: (identifier: string, message: string | null) => void;
  onMoved: BoardMoveReceipt;
  onFocused: () => void;
  rows: IssueRow[];
  statusCounts: NonNullable<IssueListData["statusCounts"]>;
  team: string;
  options: WorkspaceOptions;
  onOpen: (id: string) => void;
  onRefresh: () => void;
}) {
  const hydrated = useHydrated();
  const statuses = options.statuses
    .filter((status) => status.teamId === team)
    .sort((a, b) => a.position - b.position);
  const region = useRef<HTMLDivElement>(null);
  const dragged = useRef<BoardDrag | null>(null);
  const noticesRegion = useRef<HTMLDivElement>(null);
  const [focusNotice, setFocusNotice] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!move || refreshing) return;
    const row = rows.find((row) => row.identifier === move.identifier);
    if (revision === move.revision && (!row || row.version < move.version)) return;
    if (row && row.version < move.version) return;
    setColumn(row?.status.id ?? move.status);
    if (row) {
      const assigneeControl = move.field === "assignee" && region.current?.querySelector(
        `[data-assignee-identifier="${move.identifier}"]`,
      );
      const control = (assigneeControl || region.current?.querySelector(
        `[data-status-identifier="${move.identifier}"], [data-decision-identifier="${move.identifier}"]`,
      )) as unknown as HTMLSelectElement | HTMLButtonElement | null;
      if (!control || control.disabled) return;
      const disclosure = control.closest("details");
      if (disclosure) disclosure.open = true;
      control.focus();
    } else {
      const location = move.field === "status" ? move.statusName : `${move.statusName}, ${move.assigneeName}`;
      onBoardNotice(
        move.identifier,
        `${move.rejected ? "The requested move was not applied. Current server location is" : "Moved to"} ${location}. This issue is outside the current page or filters. Open issue to continue.`,
      );
      setFocusNotice(move.identifier);
    }
    onFocused();
  }, [rows, move, revision, refreshing]);
  useLayoutEffect(() => {
    if (!focusNotice) return;
    const button = noticesRegion.current?.querySelector(
      `[data-moved-issue="${focusNotice}"]`,
    ) as unknown as HTMLButtonElement | null;
    if (button) {
      button.focus();
      setFocusNotice(null);
    }
  }, [focusNotice]);
  const reconciled = move &&
    rows.find(
      (row) => row.identifier === move.identifier && row.version >= move.version,
    );
  const selectedColumn = reconciled?.status.id ?? move?.status ?? column;
  const active = statuses.some((s) => s.id === selectedColumn)
    ? selectedColumn
    : statuses[0]?.id;
  const count = (statusId: string) =>
    statusCounts.find((status) => status.key === statusId)?.count ?? 0;
  const lanes = groupByAssignee ? assigneeLanes(rows, options.operators) : [];
  function columns(lane?: Lane) {
    const Heading = lane ? "h3" : "h2";
    return statuses.map((status) => {
      const cards = (lane?.rows ?? rows).filter((row) => row.status.id === status.id);
      const total = count(status.id);
      function acceptsDrag(source: BoardDrag) {
        return ordinaryCategories.has(status.category) &&
          (!lane || lane.assignable || source.assigneeId === lane.id) &&
          (source.statusId !== status.id || (lane !== undefined && source.assigneeId !== lane.id));
      }
      return (
        <section
          key={status.id}
          className={`board-column${status.id === active ? " is-current" : ""}`}
          aria-label={`${status.name} column`}
          onDragOver={(event) => {
            if (!dragged.current || !acceptsDrag(dragged.current)) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
          }}
          onDrop={(event) => {
            const source = dragged.current;
            if (!source || !acceptsDrag(source)) return;
            event.preventDefault();
            dragged.current = null;
            void source.change({
              statusId: source.statusId === status.id ? undefined : status.id,
              assigneeOperatorId: lane && source.assigneeId !== lane.id ? lane.id : undefined,
            });
          }}
        >
          <Heading>{status.name} {!lane && <span>{total}</span>}</Heading>
          {!lane && cards.length < total && <p>Showing {cards.length} of {total}</p>}
          {cards.map((row) => (
            <BoardCard
              key={row.id}
              row={row}
              statuses={statuses}
              assignees={groupByAssignee ? options.operators : undefined}
              canEdit={options.operator.role !== "viewer"}
              onOpen={onOpen}
              onRefresh={onRefresh}
              onNotice={onBoardNotice}
              onMoved={onMoved}
              onDrag={(source) => { dragged.current = source; }}
            />
          ))}
        </section>
      );
    });
  }
  return (
    <section className="issues-board" aria-label="Issue board">
      <div ref={noticesRegion}>
        {[...notices].map(([identifier, message]) => (
          <div className="issues-notice" role="alert" key={identifier}>
            <strong>{identifier}</strong>: {message}{" "}
            <button
              data-moved-issue={identifier}
              onClick={() => onOpen(identifier)}
            >
              Open issue
            </button>
            <button onClick={() => onBoardNotice(identifier, null)}>Dismiss</button>
          </div>
        ))}
      </div>
      {team === "all" ? (
        <p role="status">Loading board…</p>
      ) : (
        <>
          <label className="board-column-picker">
            Board column
            <select
              aria-label="Board column"
              disabled={!hydrated}
              value={active ?? ""}
              onChange={(e) => setColumn(e.target.value)}
            >
              {statuses.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({count(s.id)})
                </option>
              ))}
            </select>
          </label>
          <div
            className={groupByAssignee ? "board-columns board-swimlanes" : "board-columns"}
            style={groupByAssignee ? { "--board-column-count": statuses.length } as CSSProperties : undefined}
            ref={region}
            tabIndex={0}
            role="region"
            aria-label="Workflow columns"
          >
            {groupByAssignee ? lanes.map((lane) => (
              <section
                key={lane.id ?? "unassigned"}
                className="board-lane"
                aria-label={`${lane.name} lane`}
              >
                <h2>{lane.name}</h2>
                {columns(lane)}
              </section>
            )) : columns()}
          </div>
        </>
      )}
    </section>
  );
}
