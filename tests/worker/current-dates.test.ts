import { reset } from "cloudflare:test";
import { expect, it, vi } from "vitest";
import { setupAdministration } from "./administration-fixture";
import type { CurrentProjection } from "../../src/core/features/streams/projection";

async function checkNowAtMidnight() {
  const f = await setupAdministration();
  await f.mutate("/settings", "PATCH", { timezone: "America/Los_Angeles" });
  const team = f.initial.teams[0]!;
  const status = (category: string) => team.statuses.find(s => s.category === category)!.id;
  const started = await f.create({ title: "Investigate payment retries", statusId: status("started"), dueDate: "2026-03-20" });
  const backlog = await f.create({ title: "Reconcile overdue settlements", dueDate: "2026-03-07" });
  const unstarted = await f.create({ title: "Review payment failure alert", statusId: status("unstarted"), dueDate: "2026-03-07" });
  const canceled = await f.create({ statusId: status("canceled"), dueDate: "2026-03-01" });
  const completed = await f.create({ statusId: status("completed"), dueDate: "2026-03-01" });
  const duplicate = await f.create({ dueDate: "2026-03-01" });
  expect((await f.call(`/issues/${duplicate.identifier}/duplicate`, "POST", {
    expectedVersion: duplicate.version, canonicalIdentifier: started.identifier,
  })).status).toBe(200);
  const intakeResponse = await f.call("/intake", "POST", { teamId: team.id, title: "Awaiting provider evidence" });
  expect(intakeResponse.status).toBe(201);
  const intake = await intakeResponse.json() as { identifier: string; version: number };
  expect((await f.call(`/issues/${intake.identifier}/defer`, "POST", {
    expectedVersion: intake.version, returnAt: new Date(Date.now() + 600000).toISOString(),
  })).status).toBe(200);
  const read = async (at: string) => {
    const response = await f.call("/current?at=" + encodeURIComponent(at));
    expect(response.status).toBe(200);
    return response.json() as Promise<CurrentProjection>;
  };
  const before = await read("2026-03-08T07:59:59.000Z"); // March 7 in the workspace
  expect(before.sections.now.map(i => i.identifier)).toEqual([started.identifier]);
  expect(before.sections.now[0]!.primaryReason).toBe("started-work");
  const after = await read("2026-03-08T08:00:00.000Z"); // March 8, before the DST jump
  expect(after.sections.now.map(i => i.identifier).sort()).toEqual([started.identifier, backlog.identifier, unstarted.identifier].sort());
  for (const issue of [backlog, unstarted]) {
    expect(after.sections.now.find(i => i.identifier === issue.identifier)?.primaryReason).toBe("overdue");
    expect(after.sections.next.some(i => i.identifier === issue.identifier)).toBe(false);
  }
  const afterDst = await read("2026-03-08T10:00:00.000Z");
  expect(afterDst.sections.now).toEqual(after.sections.now);
  for (const issue of [canceled, completed, duplicate, intake])
    expect(after.sections.now.some(i => i.identifier === issue.identifier)).toBe(false);
  // Changing the workspace clock changes classification, never the stored due date.
  await f.mutate("/settings", "PATCH", { timezone: "Pacific/Honolulu" });
  expect((await read("2026-03-08T08:00:00.000Z")).sections.now.map(i => i.identifier)).toEqual([started.identifier]);
  expect((await (await f.call("/issues/" + backlog.identifier)).json() as { dueDate: string }).dueDate).toBe("2026-03-07");
}

async function checkNextAcrossCycles() {
  const f = await setupAdministration();
  await f.mutate("/settings", "PATCH", { timezone: "America/Los_Angeles" });
  const team = f.initial.teams[0]!;
  const status = (category: string) => team.statuses.find(s => s.category === category)!.id;
  const create = (extra: Record<string, unknown>) => f.create({ statusId: status("unstarted"), ...extra });
  const day = (date: string) => create({ title: "Due on " + date, dueDate: date });
  const yesterday = await day("2030-03-09");
  const today = await day("2030-03-10");
  const seventh = await day("2030-03-17");
  const eighth = await day("2030-03-18");
  const backlog = await create({ statusId: status("backlog"), dueDate: "2030-03-17" });
  const started = await create({ statusId: status("started"), dueDate: "2030-03-17" });
  const completed = await create({ statusId: status("completed"), dueDate: "2030-03-17" });
  const cycle = async (teamId: string, name: string, start: string, end: string) => {
    const state = await f.mutate("/settings/cycles", "POST", { teamId, name, startsLocal: start + "T00:00", endsLocal: end + "T00:00" });
    return state.cycles.find(c => c.name === name)!;
  };
  const active = await cycle(team.id, "Settlement recovery", "2030-03-09", "2030-03-11");
  const next = await cycle(team.id, "Settlement hardening", "2030-03-11", "2030-03-18");
  const later = await cycle(team.id, "Provider migration", "2030-03-18", "2030-03-25");
  const activeIssue = await create({ cycleId: active.id });
  const nextIssue = await create({ cycleId: next.id });
  const laterIssue = await create({ cycleId: later.id });
  const overdueCycle = await create({ cycleId: active.id, dueDate: "2030-03-09" });
  const backlogCycle = await create({ cycleId: active.id, statusId: status("backlog") });
  const teams = await f.mutate("/settings/teams", "POST", { name: "Infrastructure", identifierPrefix: "INFRA" });
  const other = teams.teams.find(t => t.identifierPrefix === "INFRA")!;
  await cycle(other.id, "Infrastructure active", "2030-03-01", "2030-03-15");
  const otherNext = await cycle(other.id, "Infrastructure next", "2030-03-15", "2030-03-22");
  const otherIssue = await f.create({ teamId: other.id, statusId: other.statuses.find(s => s.category === "unstarted")!.id, cycleId: otherNext.id });
  const intakeResponse = await f.call("/intake", "POST", { teamId: team.id, title: "Assess provider retry evidence" });
  expect(intakeResponse.status).toBe(201);
  const intake = await intakeResponse.json() as { identifier: string; version: number };
  expect((await f.call("/issues/" + intake.identifier, "PATCH", { expectedVersion: intake.version, dueDate: "2030-03-10" })).status).toBe(200);
  const read = async (at: string) => {
    const response = await f.call("/current?at=" + encodeURIComponent(at));
    expect(response.status).toBe(200);
    return response.json() as Promise<CurrentProjection>;
  };
  const before = await read("2030-03-10T07:59:59.000Z"); // Still March 9 in Los Angeles
  expect(before.sections.next.some(i => i.identifier === seventh.identifier)).toBe(false);
  const atMidnight = await read("2030-03-10T08:00:00.000Z");
  const afterDst = await read("2030-03-10T10:00:00.000Z");
  expect(afterDst.sections.next).toEqual(atMidnight.sections.next);
  expect(atMidnight.sections.next.map(i => i.identifier).sort()).toEqual([today, seventh, activeIssue, nextIssue, otherIssue].map(i => i.identifier).sort());
  for (const issue of [today, seventh])
    expect(atMidnight.sections.next.find(i => i.identifier === issue.identifier)?.primaryReason).toBe("due-within-seven-days");
  for (const issue of [activeIssue, nextIssue, otherIssue])
    expect(atMidnight.sections.next.find(i => i.identifier === issue.identifier)?.primaryReason).toBe("cycle-commitment");
  for (const issue of [yesterday, eighth, backlog, started, completed, laterIssue, overdueCycle, backlogCycle, intake])
    expect(atMidnight.sections.next.some(i => i.identifier === issue.identifier)).toBe(false);
  expect(atMidnight.sections["needs-decision"].some(i => i.identifier === intake.identifier)).toBe(true);
  expect(atMidnight.sections.now.some(i => i.identifier === overdueCycle.identifier)).toBe(true);
  // At the exact end instant, the old next cycle is active and the later one becomes next.
  const rolled = await read("2030-03-11T07:00:00.000Z");
  expect(rolled.sections.next.some(i => i.identifier === activeIssue.identifier)).toBe(false);
  expect(rolled.sections.next.some(i => i.identifier === nextIssue.identifier)).toBe(true);
  expect(rolled.sections.next.some(i => i.identifier === laterIssue.identifier)).toBe(true);
}

async function checkRecentlyDoneAcrossDst() {
  const f = await setupAdministration();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-01T08:00:00.000Z"));
  await f.mutate("/settings", "PATCH", { timezone: "America/Los_Angeles" });
  const team = f.initial.teams[0]!;
  const completed = team.statuses.find(s => s.category === "completed")!.id;
  const first = await f.create({ title: "Restore settlement receipts", statusId: completed });
  vi.setSystemTime(new Date("2026-03-02T07:59:59.000Z")); // Still March 1 locally.
  const last = await f.create({ title: "Repair settlement retry counters", statusId: completed });
  const read = async (at: string) => {
    const response = await f.call("/current?at=" + encodeURIComponent(at));
    expect(response.status).toBe(200);
    return response.json() as Promise<CurrentProjection>;
  };
  const identifiers = (projection: CurrentProjection) => projection.sections["recently-done"].map(i => i.identifier);
  expect(identifiers(await read("2026-03-01T07:59:59.999Z"))).toEqual([]);
  expect(identifiers(await read("2026-03-01T08:00:00.000Z"))).toEqual([first.identifier]);
  // March 8 includes all of March 1, both before and after the DST jump.
  for (const at of ["2026-03-08T08:00:00.000Z", "2026-03-08T10:00:00.000Z", "2026-03-09T06:59:59.999Z"])
    expect(identifiers(await read(at))).toEqual([last.identifier, first.identifier]);
  expect(identifiers(await read("2026-03-09T07:00:00.000Z"))).toEqual([]);
  // The very same instant is still March 8 in Honolulu: membership uses the workspace date.
  await f.mutate("/settings", "PATCH", { timezone: "Pacific/Honolulu" });
  expect(identifiers(await read("2026-03-09T07:00:00.000Z"))).toEqual([last.identifier]);
}

async function checkCompletionOrder() {
  const f = await setupAdministration();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-19T12:00:00.000Z"));
  const team = f.initial.teams[0]!;
  const status = (category: string) => team.statuses.find(s => s.category === category)!.id;
  const older = await f.create({ title: "Repair duplicate charge detection", priority: "urgent", dueDate: "2026-10-01", statusId: status("completed") });
  const high = await f.create({ title: "Investigate checkout errors", priority: "high", statusId: status("started") });
  vi.setSystemTime(new Date("2026-10-19T12:01:00.000Z"));
  const newer = await f.create({ title: "Complete recovery runbook", priority: "none", statusId: status("completed") });
  const low = await f.create({ title: "Review retry telemetry", priority: "low", statusId: status("started") });
  const ties = [await f.create(), await f.create()];
  expect((await f.call("/issues/bulk", "POST", {
    issues: ties.map(i => ({ identifier: i.identifier, expectedVersion: i.version })),
    changes: { statusId: status("completed") },
  })).status).toBe(200);
  vi.setSystemTime(new Date("2026-10-19T12:02:00.000Z"));
  const editedResponse = await f.call("/issues/" + older.identifier, "PATCH", { expectedVersion: older.version, title: "Repair duplicate charge detection — documented" });
  expect(editedResponse.status).toBe(200);
  const edited = await editedResponse.json() as { version: number; completedAt: string; updatedAt: string };
  expect(edited.completedAt).toBe("2026-10-19T12:00:00.000Z");
  expect(edited.updatedAt > edited.completedAt).toBe(true);
  const read = async () => {
    const response = await f.call("/current");
    expect(response.status).toBe(200);
    return response.json() as Promise<CurrentProjection>;
  };
  const stream = await read();
  expect(stream.sections.now.map(i => i.identifier)).toEqual([high.identifier, low.identifier]);
  expect(stream.sections["recently-done"].map(i => i.identifier)).toEqual([newer, ...ties].map(i => i.identifier).sort().concat(older.identifier));
  expect(stream.sections["recently-done"].every(i => i.primaryReason === "completed-within-seven-days")).toBe(true);
  expect((await read()).sections).toEqual(stream.sections);
  expect((await f.call("/issues/" + older.identifier, "PATCH", { expectedVersion: edited.version, statusId: status("started") })).status).toBe(200);
  const reopened = await read();
  expect(reopened.sections["recently-done"].some(i => i.identifier === older.identifier)).toBe(false);
  expect(reopened.sections.now[0]!.identifier).toBe(older.identifier);
}

it("[CURR-003 CURR-004 CURR-005] Current classifies Now, Next and Recently done using the workspace date", { timeout: 120_000 }, async () => {
  for (const scenario of [
    checkNowAtMidnight,
    checkNextAcrossCycles,
    checkRecentlyDoneAcrossDst,
    checkCompletionOrder,
  ]) {
    await reset();
    try {
      await scenario();
    } finally {
      vi.useRealTimers();
    }
  }
});
