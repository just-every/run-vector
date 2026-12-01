import { expect, it, vi } from "vitest";
import { contractWith } from "../contract-tags";
import type { InboxPage } from "../../src/core/features/notifications/schema";
import type { initiativeDetail } from "../../src/core/features/initiatives/schema";
import type { UpdatesPanelData } from "../../src/core/features/updates/schema";
import type { z } from "zod";
import { setupAdministration } from "./administration-fixture";
import { actor, invite, request } from "./base-auth-fixture";
import { tick } from "./due-reminders-fixture";

async function json<T>(response: Response, status = 200): Promise<T> {
  expect(response.status, await response.clone().text()).toBe(status);
  return response.json() as Promise<T>;
}

contractWith(it, "AUTO-005 PROJ-010 INIT-002",
  "scheduled project and initiative updates send once per local period and clear missed flags on posting", async () => {
    const f = await setupAdministration();
    const leadCookie = await invite("update-lead@vector.test", f.cookie);
    const leadId = await actor(leadCookie);
    const leadCall = (path: string, method = "GET", body?: unknown) =>
      request("/api" + path, method, body, leadCookie);
    const projectState = await f.mutate("/settings/projects", "POST", {
      name: "Status rollout", leadOperatorId: leadId,
    });
    const project = projectState.projects.find(p => p.name === "Status rollout")!;
    const initiative = await json<z.infer<typeof initiativeDetail>>(await f.call("/initiatives", "POST", {
      name: "Release direction", ownerOperatorId: f.owner,
    }), 201);
    const initiativePath = "/initiatives/" + initiative.id;
    const initiativePanel = initiativePath + "/updates";
    const projectPanel = "/projects/" + project.id + "/updates";
    await json(await f.call(initiativePath + "/projects", "PUT", {
      expectedVersion: initiative.version, projectIds: [project.id],
    }));
    await json(await f.call("/settings", "PATCH", { timezone: "Australia/Brisbane", reminderTime: "09:00" }));
    const readPanel = async (path: string) => json<UpdatesPanelData>(await f.call(path));
    const notices = async (call: typeof f.call) =>
      (await json<InboxPage>(await call("/notifications"))).items.filter(item => item.causes.includes("update_reminder"));
    const rollup = async () => (await json<z.infer<typeof initiativeDetail>>(await f.call(initiativePath))).nodes[0]!;
    const at = (instant: string) => vi.setSystemTime(new Date(instant));
    const update = { status: "at-risk", body: "Awaiting a decision on the release." };

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      at("2026-11-02T12:00:00Z");
      expect((await leadCall(initiativePanel, "POST", update)).status).toBe(403);
      expect((await leadCall(projectPanel + "/schedule", "PUT", { cadence: "weekly", weekday: 6 })).status).toBe(400);
      await json(await leadCall(projectPanel + "/schedule", "PUT", { cadence: "weekly", weekday: 5 }));
      await json(await f.call(initiativePanel + "/schedule", "PUT", { cadence: "fortnightly", weekday: 5 }));
      await f.create({ projectId: project.id });
      expect((await readPanel(projectPanel)).missedSince).toBeNull();

      await tick("2026-11-05T22:59:00Z");
      expect(await notices(leadCall)).toEqual([]);
      expect(await notices(f.call)).toEqual([]);
      at("2026-11-05T23:03:00Z");
      await Promise.all([tick("2026-11-05T23:02:00Z"), tick("2026-11-05T23:02:00Z")]);
      await tick("2026-11-05T23:03:00Z");
      const audits = await json<{ entries: { subjectRef: string }[] }>(
        await f.call("/settings/audit?kind=automation&action=update_reminder.delivered"),
      );
      expect(audits.entries.map(entry => entry.subjectRef).sort()).toEqual([project.id, initiative.id].sort());
      const projectInbox = await notices(leadCall);
      expect(projectInbox).toMatchObject([{ updateDraftHref: "/app" + projectPanel.replace(/\/updates$/, "") + "?draft=update#updates", readAt: null }]);
      expect(await notices(f.call)).toMatchObject([{ updateDraftHref: "/app" + initiativePath + "?draft=update#updates" }]);
      await json(await leadCall("/notifications/" + projectInbox[0]!.id + "/read", "POST"));
      expect((await notices(leadCall))[0]?.readAt).not.toBeNull();
      expect(await readPanel(projectPanel)).toMatchObject({
        missedSince: "2026-11-06", draft: { body: expect.stringContaining("0 of 1 issues complete") },
      });
      expect(await readPanel(initiativePanel)).toMatchObject({
        missedSince: "2026-11-06", draft: { body: expect.stringContaining("0 of 1 projects complete") },
      });
      expect(await rollup()).toMatchObject({
        missedUpdateSince: "2026-11-06", projects: [{ id: project.id, missedUpdateSince: "2026-11-06" }],
      });

      expect(await json(await leadCall(projectPanel, "POST", update), 201)).toMatchObject({
        missedSince: null, updates: [update],
      });
      expect(await json(await f.call(initiativePanel, "POST", update), 201)).toMatchObject({ missedSince: null });
      expect(await rollup()).toMatchObject({ missedUpdateSince: null, projects: [{ missedUpdateSince: null }] });

      at("2026-11-12T23:00:00Z");
      await tick("2026-11-12T23:00:00Z");
      expect(await notices(leadCall)).toHaveLength(2);
      expect(await notices(f.call)).toHaveLength(1);
      expect((await readPanel(projectPanel)).missedSince).toBe("2026-11-13");
      expect((await readPanel(initiativePanel)).missedSince).toBeNull();

      await json(await leadCall(projectPanel + "/schedule", "PUT", null));
      at("2026-11-19T23:02:00Z");
      await tick("2026-11-19T23:01:00Z");
      await tick("2026-11-19T23:02:00Z");
      expect(await notices(leadCall)).toHaveLength(2);
      expect(await notices(f.call)).toHaveLength(2);
      expect((await readPanel(initiativePanel)).missedSince).toBe("2026-11-20");
    } finally {
      vi.useRealTimers();
    }
  });
