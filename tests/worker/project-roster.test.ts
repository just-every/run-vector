import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { roleWorkspace } from "./role-fixture";

it("[PROJ-014] persists an editable roster, filters both project APIs and follows visible issues from the time of joining", async () => {
  const f = await roleWorkspace();
  const read = async (response: Response, status = 200) => {
    expect(response.status, await response.clone().text()).toBe(status);
    return response.json() as Promise<any>;
  };
  const createProject = async (name: string) => (await f.mutate("/settings/projects", "POST", {
    name, leadOperatorId: f.lead.id,
  })).projects.find(project => project.name === name)!;
  const project = await createProject("Payments roster");
  const other = await createProject("Unrelated roster");
  const path = "/projects/" + project.id;
  const membership = "/settings" + path + "/members/";
  const before = await f.create({ teamId: f.team.id, projectId: project.id, title: "Before joining" });
  const subscriptions = async () => (await read(await f.member.call("/subscriptions"))).subscriptions
    .filter((row: any) => row.subjectType === "project" && row.subjectId === project.id);
  const notices = async () => (await read(await f.member.call("/notifications?limit=50"))).items;
  const assertNotices = async (issue: { identifier: string }, expected: number) =>
    expect((await notices()).filter((item: any) => item.identifier === issue.identifier)).toHaveLength(expected);

  expect(await subscriptions()).toEqual([]);
  expect((await read(await f.call(path))).members).toEqual([]);
  expect((await f.member.call(membership + f.member.id, "PUT")).status).toBe(200);
  const [automatic] = await subscriptions();
  expect(automatic).toMatchObject({ name: project.name, available: true, projectMember: true });
  expect((await f.member.call(membership + f.member.id, "PUT")).status).toBe(200);
  expect((await subscriptions()).map((row: any) => row.id)).toEqual([automatic.id]);
  expect((await f.member.call("/subscriptions/" + automatic.id, "DELETE")).status).toBe(404);
  const membershipAudits = () => env.DB.prepare(
    "SELECT action FROM audit_records WHERE subject_id=? AND action LIKE 'project.member_%' ORDER BY rowid",
  ).bind(project.id).all<{action: string}>();
  expect((await membershipAudits()).results.map(row => row.action)).toEqual(["project.member_added"]);

  for (const method of ["PUT", "DELETE"]) {
    expect((await f.guest.call(membership + f.member.id, method)).status).toBe(403);
  }
  const foreignWorkspace = "01J00000000000000000009998";
  const foreignOperator = "01J00000000000000000009999";
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES(?,'Other workspace','UTC','2026-01-01','2026-01-01')").bind(foreignWorkspace),
    env.DB.prepare("INSERT INTO operators(id,workspace_id,name,email,created_at,updated_at) VALUES(?,?,'Other operator','other@roster.test','2026-01-01','2026-01-01')").bind(foreignOperator, foreignWorkspace),
  ]);
  expect((await f.admin.call(membership + foreignOperator, "PUT")).status).toBe(400);
  for (const surface of ["call", "api"] as const) {
    const fetch = f.people.owner[surface];
    const detail = await read(await fetch(path));
    expect(detail.lead.id).toBe(f.lead.id);
    expect(detail.members.map((member: any) => member.id)).toEqual([f.member.id]);
    expect((await read(await fetch("/projects?member=" + f.member.id + "&lifecycle=planned"))).projects
      .map((row: any) => row.id)).toEqual([project.id]);
    expect((await read(await fetch("/projects?member=" + f.lead.id))).projects).toEqual([]);
  }
  expect((await read(await f.guest.call(path))).members.map((member: any) => member.id)).toEqual([f.member.id]);

  const followed = await f.create({ teamId: f.team.id, projectId: project.id, title: "After joining" });
  const unrelated = await f.create({ teamId: f.team.id, projectId: other.id, title: "Different project" });
  const privateTeam = (await f.mutate("/settings/teams", "POST", {
    name: "Private roster contributions", identifierPrefix: "ROSTER", isPrivate: true,
  })).teams.find(team => team.name === "Private roster contributions")!;
  const hidden = await f.create({ teamId: privateTeam.id, projectId: project.id, title: "Private contribution" });
  await assertNotices(before, 0);
  await assertNotices(unrelated, 0);
  await assertNotices(hidden, 0);
  await assertNotices(followed, 1);
  await assertNotices(followed, 1);

  const explicit = await read(await f.member.call("/subscriptions", "POST", {
    subjectType: "project", subjectId: project.id,
  }), 201);
  expect((await subscriptions()).map((row: any) => row.id)).toEqual([explicit.id]);
  expect((await f.admin.call(membership + f.member.id, "DELETE")).status).toBe(200);
  expect((await f.admin.call(membership + f.member.id, "DELETE")).status).toBe(200);
  expect((await read(await f.call(path))).members).toEqual([]);
  expect((await read(await f.call("/projects?member=" + f.member.id))).projects).toEqual([]);
  expect((await subscriptions()).map((row: any) => row.id)).toEqual([explicit.id]);
  expect((await membershipAudits()).results.map(row => row.action)).toEqual(["project.member_added", "project.member_removed"]);

  await read(await f.member.call("/subscriptions/" + explicit.id, "DELETE"));
  expect(await subscriptions()).toEqual([]);
  const removed = await f.create({ teamId: f.team.id, projectId: project.id, title: "After removal" });
  await assertNotices(removed, 0);
});
