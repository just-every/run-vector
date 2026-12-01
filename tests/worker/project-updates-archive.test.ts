import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { setupAdministration } from "./administration-fixture";
import { actor, invite, request } from "./base-auth-fixture";
import { archiveRows, destination, finalBody, freshTarget, httpExport, stageArchive, targetCall, targetSignIn } from "./http-archive-fixture";

it("[PROJ-010 DATA-001] exports and restores every project update and follower notice field", async () => {
  const source = await setupAdministration();
  expect((await source.call("/setup/complete", "POST", { confirmed: true })).status).toBe(200);
  const email = "project-update-archive@vector.test";
  const cookie = await invite(email, source.cookie);
  const followerId = await actor(cookie);
  const follower = (path: string, method = "GET", body?: unknown) =>
    request("/api" + path, method, body, cookie);
  const project = (await source.mutate("/settings/projects", "POST", {
    name: "Archive delivery", leadOperatorId: source.owner,
  })).projects.find(row => row.name === "Archive delivery")!;
  const path = "/projects/" + project.id;
  const subscription = await follower("/subscriptions", "POST", { subjectType: "project", subjectId: project.id });
  expect(subscription.status, await subscription.text()).toBe(201);
  const draft = await source.call(path + "/updates/draft");
  expect(draft.status).toBe(200);
  const { audience } = await draft.json() as { audience: string };
  const posted = await source.call(path + "/updates", "POST", {
    requestId: crypto.randomUUID(), status: "at-risk", body: "**Portable project update**", audience,
  });
  expect(posted.status, await posted.clone().text()).toBe(201);
  const update = await posted.json() as { id: string };
  const inbox = await follower("/notifications");
  expect(inbox.status).toBe(200);
  const notice = (await inbox.json() as { items: { id: string; eventId: string }[] }).items.find(item => item.eventId === update.id);
  expect(notice).toBeDefined();
  expect((await follower("/notifications/" + notice!.id + "/read", "POST")).status).toBe(200);

  const tables = ["project_updates", "project_update_notifications"] as const;
  const rows = (db: D1Database) => Promise.all(tables.map(async table =>
    (await db.prepare("SELECT * FROM " + table + " ORDER BY id").all()).results,
  ));
  const before = await rows(env.DB);
  expect(before[0]).toEqual([expect.objectContaining({ id: update.id })]);
  expect(before[1]).toEqual([expect.objectContaining({ id: notice!.id, recipient_id: followerId, read_at: expect.any(String) })]);
  const records = await httpExport(source.call);
  expect(tables.map(table => archiveRows(records, table))).toEqual(before);

  const targetCookie = await freshTarget();
  const job = await stageArchive(records, targetCookie);
  const finalized = await targetCall("/api/portability/imports/" + job + "/finalize", "POST", finalBody(records), targetCookie);
  expect(finalized.status, await finalized.text()).toBe(200);
  expect(await rows(destination.ARCHIVE_TARGET_DB)).toEqual(before);

  expect((await targetCall("/auth/request", "POST", { email })).status).toBe(409);
  const historicalOwner = await targetSignIn();
  const approval = await targetCall("/api/data/restore/operators/" + followerId, "POST", {}, historicalOwner);
  expect(approval.status, await approval.text()).toBe(200);
  const historicalFollower = await targetSignIn(email);
  const restored = await targetCall("/api" + path, "GET", undefined, historicalFollower);
  expect(restored.status).toBe(200);
  expect(await restored.json()).toMatchObject({ updates: [update] });
  const restoredInbox = await targetCall("/api/notifications", "GET", undefined, historicalFollower);
  expect(restoredInbox.status).toBe(200);
  const { items } = await restoredInbox.json() as { items: { id: string; readAt: string }[] };
  expect(items.find(item => item.id === notice!.id)).toMatchObject({ readAt: before[1][0].read_at });
}, 90_000);
