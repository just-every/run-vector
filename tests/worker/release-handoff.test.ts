import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { env } from "cloudflare:workers";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { z } from "zod";
import { beforeAll, expect, it } from "vitest";
import { InitialResourceProvider } from "../../src/core/app/initial-resources";
import { ViewerTimeProvider } from "../../src/core/app/viewer-time";
import { issueListQuerySchema, issueListSchema } from "../../src/core/features/issues/list-schema";
import { issueDetailSchema, type IssueDetailData } from "../../src/core/features/issues/ui/data";
import {
  issueListApiUrl,
  issueListLayoutQuery,
  resetSavedViewQuery,
} from "../../src/core/features/issues/ui/issue-list-controls";
import { MentionOperatorsProvider } from "../../src/core/features/notifications/ui/mention-operators";
import { currentStreamSchema, myWorkSchema } from "../../src/core/features/streams/ui/data";
import { StreamPlanningProvider } from "../../src/core/features/streams/ui/stream-planning-state";
import { StreamWorkspace } from "../../src/core/features/streams/ui/stream-workspace";
import { savedViewSchema } from "../../src/core/features/views/schema";
import { request } from "./base-auth-fixture";
import { ids, setup } from "./bulk-parent-fixture";
import { testCookie } from "./native-fixture";
import { sampleBindings } from "./sample-auth-fixture";

beforeAll(setup);

async function viewer(operatorId: string) {
  const session = await testCookie(env.DB, operatorId);
  return async (url: string, method = "GET", body?: unknown, expected = 200) => {
    const response = await request(url, method, body, session, {
      ...sampleBindings,
      NOTIFICATION_EMAIL_ENABLED: "false",
    });
    expect(response.status, method + " " + url).toBe(expected);
    return response.json();
  };
}
type Viewer = Awaited<ReturnType<typeof viewer>>;
type Item = Pick<IssueDetailData, "identifier" | "version">;

async function create(
  api: Viewer,
  title: string,
  assigneeOperatorId: string | null,
  statusId: string = ids.flowStarted,
  teamId: string = ids.flow,
) {
  return issueDetailSchema.parse(
    await api(
      "/api/issues",
      "POST",
      {
        title,
        teamId,
        assigneeOperatorId,
        statusId,
      },
      201,
    ),
  );
}

async function patch(api: Viewer, item: Item, changes: object) {
  return issueDetailSchema.parse(
    await api("/api/issues/" + item.identifier, "PATCH", { expectedVersion: item.version, ...changes }),
  );
}

async function link(api: Viewer, from: Item, to: Item, direction: "blocked-by" | "blocks" | "related") {
  const result = await api("/api/issues/" + from.identifier + "/dependencies", "POST", {
    expectedVersion: from.version,
    relatedIdentifier: to.identifier,
    relatedVersion: to.version,
    direction,
  });
  return z.object({ issue: issueDetailSchema, relatedIssue: issueDetailSchema }).parse(result);
}

function locations(sections: Record<string, Item[]>, issue: Item) {
  return Object.entries(sections).flatMap(([section, rows]) =>
    rows.filter((row) => row.identifier === issue.identifier).map(() => section),
  );
}

// Read fresh resources on every render, including the viewer's persisted filters.
async function render(api: Viewer, surface: "current" | "my-work", selectedIdentifier?: string) {
  const urls = [
    "/api/" + surface,
    "/api/preferences/" + surface,
    "/api/options",
    "/api/settings/personal-time",
  ];
  if (selectedIdentifier) urls.push("/api/issues/" + selectedIdentifier);
  const values = Object.fromEntries(await Promise.all(urls.map(async (url) => [url, await api(url)])));
  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: ["/app"] }),
  });
  const stream = h(StreamWorkspace, { surface, selectedIdentifier });
  const planning = h(StreamPlanningProvider, { children: stream });
  const operators = h(MentionOperatorsProvider, { children: planning });
  const clock = h(ViewerTimeProvider, { children: operators });
  const resources = h(InitialResourceProvider, { values, children: clock });
  return renderToStaticMarkup(h(RouterContextProvider, { router, children: resources }));
}

function visibleText(markup: string) {
  return markup
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

it("hands off one card, tracks two blockers across teams and restores the saved board on reopen", async () => {
  const sarah = await viewer(ids.sarah);
  const maya = await viewer(ids.maya);
  const check = await create(sarah, "Cedar device check", ids.sarah, ids.flowUnstarted);
  const build = await create(sarah, "Cedar packaging", null, ids.platformStarted, ids.platform);
  const release = await create(sarah, "Cedar launch", ids.sarah);
  const { issue: linked, relatedIssue: prerequisite } = await link(sarah, release, check, "blocked-by");
  expect(prerequisite.dependencies).toEqual([
    { direction: "blocks", identifier: release.identifier, title: release.title },
  ]);
  const { issue: packaging, relatedIssue: planned } = await link(sarah, build, linked, "blocks");
  expect(planned.dependencies.map((link) => link.direction)).toEqual(["blocked-by", "blocked-by"]);
  const releaseUrl = "/api/issues/" + release.identifier;
  const saved = savedViewSchema.parse(
    await sarah(
      "/api/views",
      "POST",
      {
        name: "Cedar held up",
        isShared: true,
        layout: "board",
        query: { q: "Cedar", team: ids.flow, blocked: "blocked" },
      },
      201,
    ),
  );
  const planning = async (api: Viewer, filters: object) => {
    const query = issueListQuerySchema.parse({ q: "Cedar", team: ids.flow, ...filters });
    return issueListSchema.parse(await api(issueListApiUrl(issueListLayoutQuery(query, "board"))));
  };

  async function verify(oldQueue: string[], newQueue: string[], blockers: Item[]) {
    const prior = myWorkSchema.parse(await sarah("/api/my-work")).sections;
    const next = myWorkSchema.parse(await maya("/api/my-work")).sections;
    expect(locations(prior, check)).toEqual(oldQueue);
    expect(locations(next, check)).toEqual(newQueue);
    expect(locations(prior, release)).toEqual([blockers.length ? "waiting" : "now"]);
    const current = currentStreamSchema.parse(await maya("/api/current")).sections;
    expect(locations(current, release)).toEqual(["now"]);
    const reason = current.now.find((row) => row.id === release.id)?.contextReasons;
    expect(reason?.includes("unresolved-dependency")).toBe(blockers.length > 0);

    // Count incoming edges independently of the list, detail and stream projections.
    const rows = await env.DB.prepare(
      `
      SELECT i.identifier, s.category FROM issue_dependencies d
      JOIN issues i ON i.id=d.blocking_issue_id JOIN workflow_statuses s ON s.id=i.status_id
      WHERE d.blocked_issue_id=?
    `,
    )
      .bind(release.id)
      .all<{ identifier: string; category: string }>();
    expect(rows.results).toHaveLength(2);
    const open = rows.results.filter((row) => !["completed", "canceled", "duplicate"].includes(row.category));
    expect(open.map((r) => r.identifier).sort()).toEqual(blockers.map((r) => r.identifier).sort());
    const detail = issueDetailSchema.parse(await maya(releaseUrl));
    expect(detail.status.category).toBe("started");
    expect(detail.version).toBe(planned.version);
    expect(detail.dependencies).toEqual(planned.dependencies);
    const active = Object.entries(detail.dependencyStates).filter(([, state]) => state.unresolved);
    expect(active.map(([id]) => id).sort()).toEqual(open.map((row) => row.identifier).sort());

    const view = savedViewSchema.parse(await maya("/api/views/" + saved.id));
    expect(view.layout).toBe("board");
    const query = issueListLayoutQuery({ ...view.query, orderView: view.id }, view.layout);
    const board = issueListSchema.parse(await maya(issueListApiUrl(query)));
    const held = open.length ? [release.identifier] : [];
    expect(board.total).toBe(held.length);
    expect(board.statusCounts).toEqual(open.length ? [{ key: ids.flowStarted, count: 1 }] : []);
    expect(board.issues.map((i) => i.identifier)).toEqual(held);
    const list = issueListSchema.parse(await sarah("/api/issues?q=Cedar&blocked=blocked"));
    expect(list.issues.map((i) => i.identifier)).toEqual(held);
    const assigned = await planning(maya, { assignee: ids.maya, blocked: "unblocked" });
    expect(assigned.issues.map((i) => i.identifier)).toEqual(newQueue.length ? [check.identifier] : []);
  }

  await verify(["next"], [], [check, build]);
  const before = (await planning(sarah, { assignee: ids.sarah })).issues.find((row) => row.id === check.id)!;
  await patch(sarah, before, { assigneeOperatorId: ids.maya });
  const stale = await sarah(
    "/api/issues/" + check.identifier,
    "PATCH",
    { expectedVersion: before.version, statusId: ids.flowCompleted },
    409,
  );
  expect(stale).toMatchObject({ error: "stale_version" });
  await verify([], ["next"], [check, build]);
  const previous = await render(sarah, "my-work", check.identifier);
  expect(previous).not.toContain('id="issue-row-' + check.identifier + '"');
  expect(previous).toContain("outside your open assignments");
  expect(visibleText(previous)).toContain("Assignee: Sarah Chen → Maya Ortiz");
  const [card] = (await planning(maya, { assignee: ids.maya })).issues;
  expect(card.assignee?.id).toBe(ids.maya);
  const started = await patch(maya, card, { statusId: ids.flowStarted });
  await verify([], ["now"], [check, build]);
  const running = await render(sarah, "current", release.identifier);
  const row = running.split('id="issue-row-' + release.identifier + '"')[1].split("</button>")[0];
  expect(row).toMatch(/aria-label="[^"]*Sarah Chen[^"]*Unresolved dependency/);
  expect(visibleText(row.slice(row.indexOf(">") + 1))).toContain("Unresolved dependency");
  expect(running).toContain("2 open blockers");
  expect(running).toContain("In progress · Maya Ortiz");
  expect(running).toContain("In progress · Unassigned");

  await patch(maya, started, { statusId: ids.flowCompleted });
  await verify([], [], [build]);
  const partial = await render(sarah, "current", release.identifier);
  expect(partial).toContain("1 open blocker");
  expect(partial).toContain("Done · Maya Ortiz");
  expect(partial).toContain("Cleared blocker");
  const current = currentStreamSchema.parse(await sarah("/api/current"));
  expect(locations(current.sections, check)).toEqual(["recently-done"]);
  const [done] = (await planning(maya, { assignee: ids.maya, category: "completed" })).issues;
  expect(done.identifier).toBe(check.identifier);

  await patch(sarah, packaging, { statusId: ids.platformCanceled });
  await verify([], [], []);
  const cleared = await render(sarah, "my-work", release.identifier);
  expect(cleared).toContain("No open blockers");
  expect(cleared).not.toContain("Blocked by");
  expect(await render(maya, "current", check.identifier)).toContain("No longer blocks");
  await patch(maya, done, { statusId: ids.flowStarted });
  await verify([], ["now"], [check]);
  expect(await render(sarah, "my-work", release.identifier)).toContain("1 open blocker");
});

it("recovers a hidden assignment on return and reserves caught up for an empty queue", async () => {
  const sarah = await viewer(ids.sarah);
  const alex = await viewer(ids.alex);
  const draft = await create(sarah, "Dahlia release notes", ids.alex);
  const review = await create(sarah, "Dahlia review", ids.sarah);
  const { issue: notes } = await link(sarah, draft, review, "related");
  expect(notes.dependencies).toMatchObject([{ direction: "related", identifier: review.identifier }]);
  expect(notes.dependencyStates).toEqual({});
  await alex("/api/preferences/my-work", "PUT", { filters: { attentionReason: "unresolved-dependency" } });
  const hidden = await render(alex, "my-work");
  expect(hidden).toContain("Showing 0 of 1 open assignment.");
  expect(hidden).toContain("No issues match these filters");
  expect(hidden).toContain("Reset filters");
  expect(hidden).not.toContain("all caught up");
  const bookmark = await render(alex, "my-work", notes.identifier);
  expect(bookmark).toContain("hidden by your filters");
  expect(bookmark).not.toContain("outside your open assignments");

  await alex("/api/preferences/my-work", "DELETE", {});
  const restored = await render(alex, "my-work", notes.identifier);
  expect(restored).toContain('id="issue-row-' + notes.identifier + '"');
  expect(restored).not.toContain("hidden by your filters");
  expect(visibleText(restored)).toContain("Related " + review.identifier + " " + review.title);
  expect(restored).not.toContain("open blocker");
  await patch(alex, notes, { statusId: ids.flowCompleted });
  const finished = await render(alex, "my-work");
  expect(finished).toContain("all caught up");
  expect(finished).toContain("Recently done");
  expect(finished).toContain("Open Current");
  expect(finished).toContain("Create issue");
});

it("keeps a shared Created or Subscribed view personal to each reader after Reset controls", async () => {
  const sarah = await viewer(ids.sarah);
  const maya = await viewer(ids.maya);
  const proof = await create(sarah, "Aster color proof", ids.sarah);
  const handedOff = await patch(sarah, proof, { assigneeOperatorId: ids.maya });
  const help = await create(maya, "Aster help", ids.maya);
  await patch(maya, handedOff, { statusId: ids.flowCompleted });

  for (const scope of ["created", "subscribed"] as const) {
    const saved = savedViewSchema.parse(
      await sarah(
        "/api/views",
        "POST",
        {
          name: "Aster " + scope,
          isShared: true,
          layout: "list",
          query: { scope, q: "Aster" },
        },
        201,
      ),
    );
    for (const api of [sarah, maya]) {
      const url = "/api/views/" + saved.id;
      const view = savedViewSchema.parse(await api(url));
      const list = async (query: typeof view.query) =>
        issueListSchema.parse(await api(issueListApiUrl({ ...query, orderView: view.id })));
      const expected = api === sarah ? [proof] : scope === "created" ? [help] : [help, proof];
      const rows = (await list(view.query)).issues;
      expect(rows.map((row) => row.id).sort()).toEqual(expected.map((item) => item.id).sort());
      expect(rows.every((row) => row.assignee?.id === ids.maya)).toBe(true);
      const reset = await list(resetSavedViewQuery(view.query));
      const tab = issueListSchema.parse(await api("/api/issues?scope=" + scope));
      expect(reset.total).toBe(tab.total);
      expect(reset.issues).toEqual(tab.issues);
      expect(savedViewSchema.parse(await api(url)).query).toEqual(view.query);
    }
  }
});
