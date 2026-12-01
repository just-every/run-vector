import { expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { contractWith } from "../contract-tags";
import { createApiApp } from "../../src/core/app/api";
import type { AppEnvironment } from "../../src/core/app/bindings";
import type { InboxPage } from "../../src/core/features/notifications/schema";
import type { initiativeDetail } from "../../src/core/features/initiatives/schema";
import type { UpdatesPanelData } from "../../src/core/features/updates/schema";
import type { z } from "zod";
import { setupAdministration } from "./administration-fixture";
import { actor, bindings, invite, request } from "./base-auth-fixture";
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
      const milestonePath = "/settings/projects/" + project.id + "/milestones";
      const { milestones: [milestone] } = await json<{ milestones: { id: string }[] }>(await f.call(milestonePath, "POST", {
        name: "Rollout checks", targetDate: "2026-11-01",
      }));
      await json(await f.call(milestonePath + "/" + milestone!.id, "PATCH", { completed: true }));
      await f.create({ projectId: project.id, milestoneId: milestone!.id });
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
      expect((await readPanel(projectPanel)).draft?.body).toContain("**Slipped milestones:** 1");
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

      await json(await f.call(initiativePanel, "POST", update), 201);
      await json(await f.call(initiativePanel, "POST", update), 201);
      at("2026-12-03T23:05:00Z");
      await tick("2026-12-03T23:05:00Z");
      expect(await notices(f.call)).toHaveLength(2);
      expect((await readPanel(initiativePanel)).missedSince).toBeNull();

      await f.mutate("/settings/projects/" + project.id, "PATCH", { leadOperatorId: f.owner });
      expect(await notices(leadCall)).toEqual([]);
      expect((await leadCall("/notifications/" + projectInbox[0]!.id + "/read", "POST")).status).toBe(404);
      await json(await f.call("/settings/operators/" + leadId + "/suspend", "POST", { assignments: "keep" }));
      expect((await readPanel(projectPanel)).updates[0]?.author).toContain("(Suspended)");
      const receipts = await env.DB.prepare(
        "SELECT recipient_id,read_at FROM update_reminders WHERE subject_id=? ORDER BY period_on",
      ).bind(project.id).all();
      expect(receipts.results).toEqual([
        { recipient_id: null, read_at: null }, { recipient_id: null, read_at: null },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

contractWith(it, "AUTO-005 PROJ-010 ROLE-002 ROLE-003",
  "shared updates and their mutations respect project team and workspace boundaries", async () => {
    const f = await setupAdministration();
    const cookie = await invite("update-reader@vector.test", f.cookie);
    const reader = await actor(cookie);
    const readerCall = (path: string, method = "GET", body?: unknown) =>
      request("/api" + path, method, body, cookie);
    const projectState = await f.mutate("/settings/projects", "POST", {
      name: "Scoped rollout", leadOperatorId: f.owner,
    });
    const project = projectState.projects.find(p => p.name === "Scoped rollout")!;
    const initiative = await json<{ id: string }>(await f.call("/initiatives", "POST", {
      name: "Scoped direction", ownerOperatorId: f.owner,
    }), 201);
    const projectPath = "/projects/" + project.id + "/updates";
    const initiativePath = "/initiatives/" + initiative.id + "/updates";
    const update = { status: "on-track", body: "Continuing the scope review." };
    const schedule = { cadence: "weekly", weekday: 1 };
    const extraTeam = (await f.mutate("/settings/teams", "POST", {
      name: "Other public team", identifierPrefix: "UPDOTHER",
    })).teams.find(t => t.identifierPrefix === "UPDOTHER")!;
    await f.create({ projectId: project.id });
    await f.create({ projectId: project.id, teamId: extraTeam.id });
    await json(await f.call(projectPath, "POST", update), 201);
    await json(await f.call(initiativePath, "POST", update), 201);
    expect((await readerCall(projectPath, "POST", update)).status).toBe(403);
    expect((await readerCall(projectPath + "/schedule", "PUT", schedule)).status).toBe(403);
    await json(await f.call("/settings/operators/" + reader + "/role", "PATCH", {
      role: "guest", teamIds: [f.initial.teams[0]!.id],
    }));
    expect((await readerCall("/projects/" + project.id)).status).toBe(200);
    expect((await readerCall(projectPath)).status).toBe(404);
    expect((await readerCall(initiativePath)).status).toBe(403);

    await json(await f.call("/settings/operators/" + reader + "/role", "PATCH", { role: "member" }));
    for (const path of [projectPath, initiativePath]) {
      expect(await json(await f.call(path))).toMatchObject({ schedule: null, updates: [update] });
    }
    const foreignProject = "01K00000000000000000000521";
    const foreignInitiative = "01K00000000000000000000522";
    const foreignOwner = "01K00000000000000000000523";
    await env.DB.batch([
      env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES('update-foreign','Other','UTC','now','now')"),
      env.DB.prepare("INSERT INTO operators(id,workspace_id,name,email,role,created_at,updated_at) VALUES(?,'update-foreign','Other owner','update-foreign@vector.test','owner','now','now')").bind(foreignOwner),
      env.DB.prepare("INSERT INTO projects(id,workspace_id,name,lead_operator_id,lifecycle,created_at,updated_at) VALUES(?,'update-foreign','Other project',?,'planned','now','now')").bind(foreignProject, foreignOwner),
      env.DB.prepare("INSERT INTO initiatives(id,workspace_id,name,owner_operator_id,status,created_at,updated_at) VALUES(?,'update-foreign','Other initiative',?,'planned','now','now')").bind(foreignInitiative, foreignOwner),
    ]);
    // The configured-owner bootstrap admits single-workspace databases only.
    // Retain the real signed-in API boundary in the synthetic two-workspace fixture.
    const app = new Hono<AppEnvironment>();
    app.route("/api", createApiApp());
    const callWithForeignData = (path: string, method = "GET", body?: unknown) =>
      app.request(bindings.APP_ORIGIN + "/api" + path, {
        method, headers: {
          origin: bindings.APP_ORIGIN, host: new URL(bindings.APP_ORIGIN).host,
          cookie: f.cookie, "content-type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }, bindings);
    for (const path of ["/projects/" + foreignProject + "/updates", "/initiatives/" + foreignInitiative + "/updates"]) {
      await json(await callWithForeignData(path), 404);
      await json(await callWithForeignData(path, "POST", update), 404);
      await json(await callWithForeignData(path + "/schedule", "PUT", schedule), 404);
    }
    expect((await env.DB.prepare("SELECT count(*) n FROM status_updates WHERE workspace_id='update-foreign'").first())?.n).toBe(0);
    expect((await env.DB.prepare("SELECT count(*) n FROM update_schedules WHERE workspace_id='update-foreign'").first())?.n).toBe(0);
  });
