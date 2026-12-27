import { ManualOrderBoundary, ManualOrderNotice } from '../../manual-order/ui/context';
import { useLocation, useMatch, useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from "react";
import { ApiError, fetchJson, useApiResource } from "../../../app/api-client";
import { preferenceSchema } from '../../views/schema';
import { issuePreferenceValues } from './issue-list-preferences';
import { changeIssueListFilters } from './issue-list-controls';
import { useHydrated } from '../../../app/initial-resources';
import { workspaceOptionsSchema } from "../../../shared/workspace-options";
import type { IssueListData, IssueListQuery } from "../list-schema";
import { defaultIssueListQuery, issueListSearch } from "./issue-list-controls";
import { EmptyIssueResults, IssueFilters } from "./issue-filters";
import { IssueTimeline } from "../../calendar-view/timeline";
import { IssueBoard } from "./issue-board";
import { IssueTable } from "./issue-table";
import { IssueBulk } from "./issue-bulk";
import { IssueKeyboard } from "./issue-keyboard";
import { useIssueRowFocus } from "./issue-keyboard-focus";
import { refreshIssueSelection, type IssueRow } from "./issue-selection";
import { SaveView } from "../../views/ui/saved-views";

type Props = {
  query: IssueListQuery;
  data: IssueListData | null;
  loading: boolean;
  error: Error | null;
  reload: () => void;
  onChange: (changes: Partial<IssueListQuery>) => void;
  onOpen: (identifier: string) => void;
  layout?: "list" | "board";
  title?: string;
  viewActions?: React.ReactNode;
  onReset?: () => void;
  onSwitchLayout?: () => void;
  onCreateView?: (viewId: string) => void;
  description?: string;
  before?: React.ReactNode;
  rowAction?: (issue: IssueListData["issues"][number]) => React.ReactNode;
};
const scopeNotes = { created: "Only issues you created.", subscribed: "Only issues you follow." } as const;
export function IssueListView({
  query,
  data,
  loading,
  error,
  reload,
  onChange,
  onOpen,
  layout = "list",
  title,
  viewActions,
  onReset,
  onSwitchLayout,
  onCreateView,
  description,
  before,
  rowAction,
}: Props) {
  const [timeline,setTimeline]=useState(false);
  const hydrated = useHydrated();
  const navigate = useNavigate(), pathname = useLocation({ select: location => location.pathname });
  const [tabState, setTabState] = useState<'saving' | 'error' | null>(null);
  const changeCategory = async (category: 'all' | 'backlog') => {
    if (!/^\/app\/issues(?:\/|$)/.test(pathname)) { onChange({ category }); return; }
    if (tabState === 'saving') return;
    const search = changeIssueListFilters(query, { category });
    setTabState('saving');
    try {
      // Commit the tab before its new route restores controls. Otherwise a
      // saved Backlog can immediately send an All issues navigation back.
      await fetchJson('/api/preferences/issues', preferenceSchema, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(issuePreferenceValues(search)) });
      await navigate({ to: category === 'backlog' ? '/app/issues/backlog' : '/app/issues', search });
      setTabState(null);
    } catch { setTabState('error'); }
  };
  const denied =
    error instanceof ApiError && [401, 403, 404, 410].includes(error.status);
  const invalidated =
    error instanceof ApiError &&
    error.status === 409 &&
    (error.body as { error?: string } | null)?.error ===
      "pagination_invalidated";
  const [restarted, setRestarted] = useState(false);
  useEffect(() => {
    if (invalidated) {
      setRestarted(true);
      onChange({ offset: 0, revision: "" });
    }
  }, [invalidated, onChange]);
  const visible = denied || invalidated ? null : data;
  const optionResource = useApiResource("/api/options", workspaceOptionsSchema);
  const options = denied ? null : optionResource.data;
  const [selection, setSelection] = useState(new Map<string, IssueRow>());
  const [focused, setFocused] = useState("");
  const root = useRef<HTMLElement>(null);
  const ownedFocus = useIssueRowFocus(root);
  const [boardColumn, setBoardColumn] = useState("");
  // On a phone, returning focus needs the opened card's column, even if
  // widening the search added cards in an earlier column.
  const listSearch = issueListSearch(query);
  const openedCard = useMatch({
    from: "/app/board/$identifier",
    shouldThrow: false,
    select: (match) => match.params.identifier,
  });
  const [returnCard, setReturnCard] = useState<{ identifier: string; search: string }>();
  useEffect(() => {
    if (openedCard) setReturnCard({ identifier: openedCard, search: listSearch });
  }, [openedCard, listSearch]);
  const returnColumn = returnCard?.search === listSearch
    ? visible?.issues.find((row) => row.identifier === returnCard.identifier)?.status.id
    : undefined;
  // Open searches and saved boards at a card on this page until a column is chosen.
  const firstColumn = query.q || query.orderView ? visible?.issues[0]?.status.id : undefined;
  const [boardNotices, setBoardNotices] = useState(new Map<string, string>());
  const [move, setMove] = useState<{
    identifier: string;
    status: string;
    version: number;
    revision: string;
    statusName: string;
    rejected: boolean;
  } | null>(null);
  useEffect(() => {
    if (denied) {
      setSelection(new Map());
      setBoardNotices(new Map());
      setMove(null);
    } else if (visible)
      setSelection((current) => refreshIssueSelection(current, visible.issues));
  }, [visible, denied]);
  function updatedSelection(issues: Array<{ identifier: string; version: number }>) {
    setSelection((current) => {
      const next = new Map(current);
      issues.forEach((receipt) => {
        const row = next.get(receipt.identifier);
        if (row) next.set(receipt.identifier, { ...row, version: receipt.version });
      });
      return next;
    });
  }
  const emptyPersonalScope = visible?.total === 0 && query.scope !== "all" &&
    Object.entries(query).every(([key, value]) => key === "scope" || key === "sort" || key === "grouping" || key === "pageSize" || value === defaultIssueListQuery[key as keyof IssueListQuery]);
  if (emptyPersonalScope) return <main ref={root} className="issues-browser">
    {before}<header className="issues-heading"><h1>{title}</h1></header>
    <section className="issues-empty"><p>{query.scope === "created" ? "You haven’t created any issues yet." : "You aren’t following any issues yet."}</p>
      {query.scope === "created" ? <a className="personal-empty-action" href="/app/new-issue">New issue</a> : <a className="personal-empty-action" href="/app/issues">Browse issues</a>}
    </section>
  </main>;
  return (
    <ManualOrderBoundary query={query} rows={visible?.issues ?? []} reload={reload}>
    <main
      ref={root}
      className="issues-browser"
      // The shown query and its load state, for assistive checks and tests.
      data-list-query={listSearch}
      data-list-state={loading ? "loading" : "ready"}
    >
      {before}
      <header className="issues-heading">
        <div>
          <h1>{title ?? (layout === "board" ? "Board" : "Issues")}</h1>
          {(!title || description) && <p>
            {description ?? (layout === "board"
              ? "Work through one team’s workflow."
              : "Browse issues beyond Current.")}
          </p>}
          {query.scope !== "all" && !description ? <p className="issues-scope">{scopeNotes[query.scope]}</p> : null}
        </div>
        <a href="/app/new-issue">New issue</a>
      </header>
      <nav className="issues-modes" aria-label="Issue list">
        <button
          aria-pressed={layout === "list" && query.category === "all"}
          disabled={!hydrated || tabState === 'saving'}
          onClick={() => void changeCategory('all')}
        >
          All issues
        </button>
        <button
          aria-pressed={layout === "list" && query.category === "backlog"}
          disabled={!hydrated || tabState === 'saving'}
          onClick={() => void changeCategory('backlog')}
        >
          Backlog
        </button>
        {layout === "board" && <button aria-pressed={true}>Board</button>}
        {onSwitchLayout && (
          <button disabled={!hydrated || tabState === 'saving'} onClick={onSwitchLayout}>
            {layout === "board" ? "List" : "Board"}
          </button>
        )}
        {options?.operator.role!=="guest"&&<button aria-pressed={timeline} disabled={!hydrated} onClick={()=>setTimeline(!timeline)}>Timeline</button>}
      </nav>
      {tabState === 'error' && <p role="alert">This tab could not be opened. Choose it again to retry.</p>}
      {!denied && (
        <>
          {options ? (
            <IssueFilters
              fixedGrouping={layout === "board"}
              query={query}
              options={options}
              onChange={onChange}
              onReset={onReset ?? (() => onChange(defaultIssueListQuery))}
            />
          ) : (
            optionResource.loading && (
              <p role="status">Loading filter choices…</p>
            )
          )}
          {viewActions ??
            (onCreateView && options && options.operator.role !== "viewer" && (
              <SaveView
                canShare={!!options && options.operator.role !== "guest"}
                query={query}
                layout={layout}
                limit={options?.savedViewsPerOperator}
                ownerId={options?.operator.id}
                onCreated={onCreateView}
              />
            ))}
        </>
      )}
      <ManualOrderNotice query={query} />
      {restarted && (
        <p role="status">
          Issues changed. Pagination restarted from the first page.
        </p>
      )}
      {error && !invalidated && (
        <div role="alert" className="issues-notice">
          {denied ? (
            <>
              This issue list is unavailable.{" "}
              <a href="/signin">Sign in again</a>.
            </>
          ) : (
            <>
              Could not refresh issues. {error.message}{" "}
              {visible ? "Last loaded issues are shown." : ""}{" "}
              <button onClick={reload}>Retry</button>
            </>
          )}
        </div>
      )}
      {optionResource.error && !denied && (
        <p role="alert">
          Could not load filter choices.{" "}
          <button onClick={optionResource.reload}>Retry choices</button>
        </p>
      )}
      {loading && (
        <p role="status" className={!visible && query.q ? "issues-search-loading" : undefined}>
          {visible ? "Refreshing issues…" : "Loading issues…"}
        </p>
      )}
      {visible && (
        <>
          <p className="issues-count">
            {visible.total} {visible.total === 1 ? "issue" : "issues"}
          </p>
          {layout === "list" && <IssueKeyboard root={root} rows={visible.issues} selection={selection}
            focused={focused} options={options} onRefresh={reload} onSuccess={updatedSelection} />}
          <IssueBulk
            selection={selection}
            options={options}
            onClear={() => setSelection(new Map())}
            onRefresh={reload}
            onRemove={(identifier) =>
              setSelection((current) => {
                const next = new Map(current);
                next.delete(identifier);
                return next;
              })
            }
            onSuccess={updatedSelection}
          />
          {timeline ? <IssueTimeline query={query}/> : layout === "board" ? (
            options ? (
              <IssueBoard
                search={query.q}
                column={boardColumn || returnColumn || firstColumn || ""}
                setColumn={setBoardColumn}
                notices={boardNotices}
                onBoardNotice={(identifier, message) =>
                  setBoardNotices((current) => {
                    const next = new Map(current);
                    if (message) next.set(identifier, message);
                    else next.delete(identifier);
                    return next;
                  })
                }
                move={move}
                onFocused={() => setMove(null)}
                onMoved={(updated, rejected = false) => {
                  setMove({
                    identifier: updated.identifier,
                    status: updated.status.id,
                    statusName: updated.status.name,
                    version: updated.version,
                    revision: visible.revision,
                    rejected,
                  });
                  reload();
                }}
                revision={visible.revision}
                refreshing={loading}
                rows={visible.issues}
                statusCounts={visible.statusCounts!}
                team={query.team}
                options={options}
                onOpen={onOpen}
                onRefresh={reload}
              />
            ) : (
              optionResource.loading && (
                <p role="status">Loading board workflow…</p>
              )
            )
          ) : (
            <IssueTable
              data={visible}
              grouping={query.grouping}
              selection={selection}
              setSelection={setSelection}
              onOpen={onOpen}
              focused={focused}
              setFocused={setFocused}
              ownedFocus={ownedFocus}
              rowAction={rowAction}
            />
          )}
          {!visible.issues.length && (
            <section className="issues-empty">
              {visible.total ? (
                <>
                  <h2>No issues on this page</h2>
                  <p>Choose Previous to go back a page without changing your filters.</p>
                </>
              ) : (
                <EmptyIssueResults query={query} options={options} />
              )}
              <button
                onClick={onReset ?? (() => onChange(defaultIssueListQuery))}
              >
                Reset filters and page
              </button>{" "}
              <a href="/app/new-issue">New issue</a>
            </section>
          )}
          {(layout !== "board" || visible.offset > 0 || visible.offset + visible.pageSize < visible.total) && <nav className="issues-pagination" aria-label="Issue pages">
            {(layout !== "board" || visible.offset > 0) && <button
              disabled={visible.offset === 0}
              onClick={() =>
                onChange({
                  offset: Math.max(0, visible.offset - visible.pageSize),
                  revision: visible.revision,
                })
              }
            >
              Previous
            </button>}
            <span>
              {visible.issues.length
                ? `${visible.offset + 1}–${visible.offset + visible.issues.length} of ${visible.total}`
                : `0 shown of ${visible.total}`}
            </span>
            {(layout !== "board" || visible.offset + visible.pageSize < visible.total) && <button
              disabled={visible.offset + visible.pageSize >= visible.total}
              onClick={() =>
                onChange({
                  offset: visible.offset + visible.pageSize,
                  revision: visible.revision,
                })
              }
            >
              Next
            </button>}
          </nav>}
        </>
      )}
    </main>
    </ManualOrderBoundary>
  );
}
