import { expect, it } from "vitest";
import { invite, request } from "./base-auth-fixture";
import { roleWorkspace } from "./role-fixture";

async function json<T>(response: Promise<Response>, status = 200): Promise<T> {
  const result = await response;
  expect(result.status, await result.clone().text()).toBe(status);
  return result.json() as Promise<T>;
}

it("[PROJ-010] posts an immutable update once, fans out once across the initiative tree, and enforces project authority", async () => {
  const w = await roleWorkspace();
  const owner = w.people.owner.call;
  const author = w.member.call;
  const follower = w.lead.call;
  const outsider = await w.fresh("member", false);
  const viewerCookie = await invite("project-update-viewer@roles.test", w.cookie, "viewer");
  const project = (await w.mutate("/settings/projects", "POST", {
    name: "Delivery project", leadOperatorId: w.lead.id, targetDate: "2099-01-10",
  })).projects.find(p => p.name === "Delivery project")!;
  const path = `/projects/${project.id}`;
  await w.mutate("/settings" + path, "PATCH", { lifecycle: "active" });
  const newIssue = (title: string) => json<{ identifier: string; version: number }>(
    owner("/issues", "POST", { title, teamId: w.team.id, projectId: project.id }), 201,
  );
  const original = await newIssue("Original scope");
  const parent = await json<{id: string}>(owner("/initiatives", "POST", { name: "Parent delivery", ownerOperatorId: w.lead.id }), 201);
  const child = await json<{id: string; version: number}>(owner("/initiatives", "POST", {
    name: "Child delivery", ownerOperatorId: w.lead.id, parentId: parent.id,
  }), 201);
  await json(owner(`/initiatives/${child.id}/projects`, "PUT", { projectIds: [project.id], expectedVersion: child.version }));
  for (const call of [author, follower]) {
    await json(call("/subscriptions", "POST", { subjectType: "project", subjectId: project.id }), 201);
    await json(call("/subscriptions", "POST", { subjectType: "initiative", subjectId: parent.id }), 201);
  }
  const draft = () => json<{body: string; audience: string}>(author(path + "/updates/draft"));
  const start = await draft();
  const input = { requestId: crypto.randomUUID(), audience: start.audience, status: "at-risk", body: "**Review vendor timing.**" };
  const post = (call = author) => call(path + "/updates", "POST", input);
  expect((await post(outsider.call)).status).toBe(403);
  expect((await post(w.guest.call)).status).toBe(403);
  expect((await request("/api" + path + "/updates", "POST", input, viewerCookie)).status).toBe(403);
  const posted = await json<{id: string; status: string; createdAt: string}>(post(), 201);
  expect(await json(post(), 201)).toEqual(posted);
  expect((await author(path + "/updates", "POST", { ...input, status: "off-track" })).status).toBe(409);
  const detail = await json<{health: string; updates: unknown[]}>(follower(path));
  expect(detail.health).toBe("on-track");
  expect(detail.updates).toEqual([expect.objectContaining({ id: posted.id, status: "at-risk", body: input.body })]);

  const inbox = async (call: typeof author) => (await json<{items: {id: string; eventId: string; causes: string[]; readAt: string|null}[]}>(call("/notifications")))
    .items.filter(item => item.causes.includes("project_update"));
  const notices = await inbox(follower);
  expect(notices).toEqual([expect.objectContaining({ eventId: posted.id, readAt: null })]);
  expect(await inbox(author)).toEqual([]);
  await json(follower(`/notifications/${notices[0].id}/read`, "POST", {}));
  expect((await inbox(follower))[0].readAt).not.toBeNull();

  const added = await newIssue("Added after the update");
  const done = w.team.statuses.find(status => status.category === "completed")!;
  for (const issue of [original, added])
    await json(owner("/issues/" + issue.identifier, "PATCH", { statusId: done.id, expectedVersion: issue.version }));
  const next = await draft();
  expect(next.body).toContain("since the last update");
  expect(next.body).toContain("2 newly completed");
  expect(next.body).toContain("1 added, 0 removed");
});

it("[PROJ-010] keeps mixed-private project updates and notices behind current team membership", async () => {
  const w = await roleWorkspace();
  const owner = w.people.owner.call;
  const privateTeam = (await w.mutate("/settings/teams", "POST", {
    name: "Restricted delivery", identifierPrefix: "PRIVUP", isPrivate: true,
  })).teams.find(team => team.identifierPrefix === "PRIVUP")!;
  const project = (await w.mutate("/settings/projects", "POST", {
    name: "Mixed delivery", leadOperatorId: w.member.id,
  })).projects.find(p => p.name === "Mixed delivery")!;
  for (const teamId of [w.team.id, privateTeam.id])
    await json(owner("/issues", "POST", { title: "Delivery scope", teamId, projectId: project.id }), 201);
  const path = `/projects/${project.id}`;
  const member = w.member.call;
  const membership = `/settings/teams/${privateTeam.id}/members/${w.member.id}`;
  const status = async () => json<{canPostUpdate: boolean; updates: unknown[]}>(member(path));
  expect((await status()).canPostUpdate).toBe(false);
  await json(member("/subscriptions", "POST", { subjectType: "project", subjectId: project.id }), 201);
  await json(owner(membership, "PUT", { role: "member" }));
  const { audience } = await json<{audience: string}>(owner(path + "/updates/draft"));
  const update = await json<{id: string}>(owner(path + "/updates", "POST", {
    requestId: crypto.randomUUID(), status: "off-track", body: "Restricted project information", audience,
  }), 201);
  expect((await status()).updates).toHaveLength(1);
  const notified = async () => (await json<{items: {eventId: string}[]}>(member("/notifications")))
    .items.some(item => item.eventId === update.id);
  expect(await notified()).toBe(true);
  await json(owner(membership, "DELETE"));
  expect((await status()).updates).toEqual([]);
  expect(await notified()).toBe(false);
  expect((await member(path + "/updates/draft")).status).toBe(403);
});
