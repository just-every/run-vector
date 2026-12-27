import { preferredTeam } from "./preferred-team";
import { administrationSchema } from "../../administration/schema";
import {SubscriptionFilters} from '../../subscriptions/ui/subscriptions';
import {
  useMatch,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { IssueBrowserPane } from "./issue-browser-pane";
import { useApiResource } from "../../../app/api-client";
import { issueListSchema, type IssueListData, type IssueListQuery } from "../list-schema";
import {
  changeIssueListFilters,
  issueListApiUrl,
  issueListLayoutQuery,
  issueListSearch,
} from "./issue-list-controls";
import { IssueListView } from "./issue-list-view";
export { IssueListView } from "./issue-list-view";
import { StoredIssueControls } from "./issue-list-preferences";
import { workspaceOptionsSchema } from "../../../shared/workspace-options";
import "./issues-browser.css";

// Keep the field or filter in view when refining a search on a short screen.
// Paging still starts at the top, even with a search applied.
function shouldResetScroll(current: IssueListQuery, next: IssueListQuery) {
  if (current.q !== next.q) return false;
  return !next.q || current.offset !== next.offset;
}

export function IssuesBrowser() {
  const query = useSearch({ from: "/app/issues" }),
    navigate = useNavigate();
  const opened = useMatch({
    from: "/app/issues/$identifier",
    shouldThrow: false,
  })?.params.identifier;
  const change = (changes: Partial<IssueListQuery>) => {
    const search = changeIssueListFilters(query, changes);
    // Restoring the mounted background list must keep a deep-linked issue open.
    void (opened
      ? navigate({
          to: "/app/issues/$identifier",
          params: { identifier: opened },
          search,
        })
      : navigate({ to: "/app/issues", search, resetScroll: shouldResetScroll(query, search) }));
  };
  return (
    <StoredIssueControls surface="issues" query={query} onChange={change}>
      {(onChange, onReset) => (
        <IssueBrowserSurface
          query={query}
          layout="list"
          onChange={onChange}
          onReset={onReset}
          onOpen={(identifier) =>
            void navigate({
              to: "/app/issues/$identifier",
              params: { identifier },
              search: query,
            })
          }
        />
      )}
    </StoredIssueControls>
  );
}

export function BoardBrowser() {
  const pendingSearch = useRef<{ target: string; identifier?: string } | null>(null);
  const detail = useMatch({
    from: "/app/board/$identifier",
    shouldThrow: false,
  });
  const opened = detail?.params.identifier ?? null;
  const storedQuery = useSearch({ from: "/app/board" }),
    navigate = useNavigate();
  const query = issueListLayoutQuery(storedQuery, "board");
  const currentSearch = issueListSearch(query);

  function openCard(identifier: string, search = query) {
    // An edit can precede the route render. Let the requested Board load
    // before deciding whether the clicked card is still on the page.
    const pending = pendingSearch.current;
    if (pending && pending.target !== currentSearch) {
      pending.identifier = identifier;
      return;
    }
    pendingSearch.current = null;
    void navigate({
      to: "/app/board/$identifier",
      params: { identifier },
      search,
      replace: opened === identifier,
    });
  }

  function boardLoaded(data: IssueListData | null) {
    const pending = pendingSearch.current;
    if (!pending || pending.target !== currentSearch) return;
    pendingSearch.current = null;
    const { identifier } = pending;
    if (identifier && data?.issues.some((row) => row.identifier === identifier)) {
      openCard(identifier);
    }
  }

  // Leaving a loading Board via browser Back cancels its queued selection.
  useEffect(() => () => {
    if (pendingSearch.current?.target === currentSearch) pendingSearch.current = null;
  }, [currentSearch]);

  const change = (changes: Partial<IssueListQuery>) => {
    const search = changeIssueListFilters(query, {
      ...changes,
      pageSize: 100,
      grouping: "status",
    });
    // Normalizing or restoring controls behind a deep link keeps it open.
    if (opened) return openCard(opened, search);
    const target = issueListSearch(search);
    pendingSearch.current = target === currentSearch ? null : { target };
    void navigate({ to: "/app/board", search, resetScroll: shouldResetScroll(query, search) });
  };
  return (
    <IssueBrowserPane
      identifier={opened}
      onClose={() => navigate({ to: "/app/board", search: query })}
    >
      <StoredIssueControls
        surface="board"
        query={storedQuery}
        onChange={change}
      >
        {(onChange, onReset) => (
          <IssueBrowserSurface
            query={query}
            layout="board"
            onBoardLoaded={boardLoaded}
            onChange={onChange}
            onReset={onReset}
            onOpen={openCard}
          />
        )}
      </StoredIssueControls>
    </IssueBrowserPane>
  );
}
export function IssueBrowserSurface({
  query,
  layout,
  onChange,
  onOpen,
  title,
  viewActions,
  onReset,
  description,
  before,
  rowAction,
  switchLayout = true,
  onBoardLoaded,
}: {
  query: IssueListQuery;
  layout: "list" | "board";
  onChange: (changes: Partial<IssueListQuery>) => void;
  onOpen: (identifier: string) => void;
  title?: string;
  viewActions?: React.ReactNode;
  onReset?: () => void;
  description?: string;
  before?: React.ReactNode;
  rowAction?: (issue: IssueListData["issues"][number], refresh: () => void) => React.ReactNode;
  switchLayout?: boolean;
  onBoardLoaded?: (data: IssueListData | null) => void;
}) {
  const navigate = useNavigate();
  const optionResource = useApiResource("/api/options", workspaceOptionsSchema);
  const administrationResource = useApiResource("/api/metadata", administrationSchema);
  const options = optionResource.data, administration = administrationResource.data;
  // A board reads the person's team until they explicitly choose another.
  // Keep that default local so restoring controls cannot race their choice.
  const layoutQuery = issueListLayoutQuery(query, layout);
  const shownQuery =
    layout === "board" && layoutQuery.team === "all" && options && administration && preferredTeam(options, administration)
      ? { ...layoutQuery, team: preferredTeam(options, administration) }
      : layoutQuery;
  useEffect(() => {
    if (
      shownQuery.pageSize !== query.pageSize ||
      shownQuery.grouping !== query.grouping
    )
      onChange({
        pageSize: shownQuery.pageSize,
        grouping: shownQuery.grouping,
        offset: query.offset,
      });
  }, [query, shownQuery, onChange]);
  const resource = useApiResource(
    issueListApiUrl(shownQuery),
    issueListSchema,
    5000,
    { abortPendingOnDispose: false },
  );
  useEffect(() => {
    const changed = () => resource.refreshAfterMutation();
    window.addEventListener("vector:issues-changed", changed);
    return () => window.removeEventListener("vector:issues-changed", changed);
  }, [resource.refreshAfterMutation]);
  const needsTeam = layout === "board" && layoutQuery.team === "all";
  const teamResolved = !!(options && administration);
  const teamError = needsTeam && !teamResolved ? optionResource.error || administrationResource.error : null;
  const waitingForTeam = needsTeam && !teamResolved;
  const data = waitingForTeam || teamError ? null : resource.data;
  const loading = !teamError && (waitingForTeam || resource.loading);
  useEffect(() => {
    if (!loading) onBoardLoaded?.(data);
  }, [data, loading, onBoardLoaded]);
  return (
    <IssueListView
      query={shownQuery}
      {...resource}
      data={data}
      error={teamError || resource.error}
      loading={loading}
      // Row mutations also publish issues-changed. Join that draining refresh
      // instead of canceling its read with a second explicit reload.
      reload={() => {
        if (needsTeam) {
          if (!options || optionResource.error) optionResource.reload();
          if (!administration || administrationResource.error) administrationResource.reload();
        }
        void resource.refreshAfterMutation();
      }}
      layout={layout}
      title={title}
      viewActions={viewActions}
      onChange={onChange}
      onOpen={onOpen}
      onReset={onReset}
      description={description}
      before={<>{before}<SubscriptionFilters team={shownQuery.team} label={shownQuery.label}/></>}
      rowAction={rowAction && ((issue) => rowAction(issue, resource.refreshAfterMutation))}
      onSwitchLayout={switchLayout ? () =>
        void navigate({ to: layout === "board" ? "/app/issues" : "/app/board" }) : undefined}
      onCreateView={(viewId) =>
        void navigate({ to: "/app/views/$viewId", params: { viewId } })
      }
    />
  );
}
