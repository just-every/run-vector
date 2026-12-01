import { expect, it } from "vitest";
import type { WorkspaceOptions } from "../../src/core/shared/workspace-options";
import type { copyIssue } from "../../src/core/features/issue-copy/service";
import type { IssueDetailData } from "../../src/core/features/issues/ui/data";
import { receipt } from "./subissues-fixture";
import { roleWorkspace } from "./role-fixture";

it("[ISSUE-014 ROLE-009] team managers create labels that apply and filter only in their team", async () => {
  const w = await roleWorkspace();
  const { team, lead, member, guest } = w;
  const outsider = await w.fresh("member", false);
  const otherName = "Other label team";
  const other = (await w.mutate("/settings/teams", "POST", {
    name: otherName, identifierPrefix: "LABOTHER",
  })).teams.find((candidate) => candidate.name === otherName)!;

  await w.mutate(`/settings/teams/${team.id}/privacy`, "PUT", { isPrivate: true });
  await w.mutate("/settings/labels/creation", "PUT", { membersMayCreate: false });
  const options = async (person: typeof lead) => receipt<WorkspaceOptions>(await person.call("/options"), 200);
  const creation = `/settings/teams/${team.id}/labels`;
  const input = { name: "Private regression review", color: "#446688" };
  const { id: labelId } = await receipt<{ id: string; teamId: string }>(await lead.call(creation, "POST", input), 201);
  expect((await lead.call(creation, "POST", input)).status).toBe(409);
  expect((await w.call(`/settings/teams/${other.id}/labels`, "POST", input)).status).toBe(201);
  expect((await lead.call(`/settings/teams/${other.id}/labels`, "POST", input)).status).toBe(403);
  expect((await member.call(creation, "POST", { ...input, name: "Member review" })).status).toBe(403);
  expect((await guest.call(creation, "POST", input)).status).toBe(403);

  await w.mutate("/settings/labels", "POST", input);
  await w.mutate("/settings/labels", "POST", { ...input, name: "Workspace regression review" });
  const leadOptions = await options(lead);
  const workspaceLabel = leadOptions.labels.find((label) => label.name === "Workspace regression review")!;
  expect(leadOptions.labels).toContainEqual({ id: labelId, teamId: team.id, ...input });
  expect(leadOptions.teams.find(({ id }) => id === team.id)?.canCreateLabels).toBe(true);
  expect((await options(member)).teams.find(({ id }) => id === team.id)?.canCreateLabels).toBe(false);
  const slaLabels = (await receipt<{ labels: Pick<WorkspaceOptions["labels"][number], "id" | "name" | "teamId">[] }>(
    await lead.call(`/settings/teams/${team.id}/sla`), 200,
  )).labels;
  expect(slaLabels).toContainEqual({ id: labelId, teamId: team.id, name: input.name });
  expect(slaLabels.map(({ id }) => id)).toContain(workspaceLabel.id);
  expect(slaLabels.every(label => !label.teamId || label.teamId === team.id)).toBe(true);

  const local = await receipt<IssueDetailData>(await lead.call("/issues", "POST", {
    title: "Review our regression", teamId: team.id,
  }), 201);
  const updated = await receipt<IssueDetailData>(await lead.call(`/issues/${local.identifier}`, "PATCH", {
    expectedVersion: local.version, labelIds: [labelId, workspaceLabel.id],
  }), 200);
  expect(updated.labels.map(({ id }) => id)).toEqual(expect.arrayContaining([labelId, workspaceLabel.id]));
  const filtered = await receipt<{ issues: IssueDetailData[] }>(await lead.call(`/issues?team=${team.id}&label=${labelId}`), 200);
  expect(filtered.issues.map(({ identifier }) => identifier)).toEqual([local.identifier]);

  const foreign = await receipt<IssueDetailData>(await outsider.call("/issues", "POST", {
    title: "Review another regression", teamId: other.id,
  }), 201);
  for (const send of [lead.call, outsider.call, outsider.api]) {
    expect((await send(`/issues/${foreign.identifier}`, "PATCH", {
      expectedVersion: foreign.version, labelIds: [labelId],
    })).status).toBe(400);
    expect((await send("/issues", "POST", {
      title: "Invalid label scope", teamId: other.id, labelIds: [labelId],
    })).status).toBe(400);
  }
  expect((await outsider.call("/issues/bulk", "POST", {
    issues: [{ identifier: foreign.identifier, expectedVersion: foreign.version }],
    changes: { labelIds: [labelId] },
  })).status).toBe(409);
  const unchanged = await receipt<IssueDetailData>(await outsider.call(`/issues/${foreign.identifier}`), 200);
  expect(unchanged.version).toBe(foreign.version);
  expect(unchanged.labels).toEqual([]);
  const outsiderOptions = await options(outsider);
  expect(outsiderOptions.labels.map(({ id }) => id)).toContain(workspaceLabel.id);
  expect(outsiderOptions.labels.map(({ id }) => id)).not.toContain(labelId);
  expect((await outsider.api(`/labels/${labelId}`)).status).toBe(404);
  const subscriptions = await receipt<{ subjects: { subjectId: string }[] }>(await outsider.call("/subscriptions"), 200);
  expect(subscriptions.subjects.map(({ subjectId }) => subjectId)).not.toContain(labelId);
  const adminAudit = await receipt<{ entries: { subjectRef: string }[] }>(await w.admin.call(`/settings/audit?subject=${labelId}`), 200);
  expect(adminAudit.entries).toEqual([]);

  const saved = await receipt<{ id: string }>(await lead.call("/views", "POST", {
    name: "Review tagged issues", isShared: true, query: { label: labelId },
  }), 201);
  expect((await outsider.call(`/views/${saved.id}`)).status).toBe(404);
  expect((await outsider.call("/views", "POST", {
    name: "Unavailable label filter", query: { label: labelId },
  })).status).toBe(404);
  const visibleViews = await receipt<{ views: { id: string }[] }>(await outsider.call("/views"), 200);
  expect(visibleViews.views.map(({ id }) => id)).not.toContain(saved.id);
  const hits = await receipt<{ savedViews: { id: string }[] }>(
    await outsider.call("/search?q=Review%20tagged%20issues"), 200,
  );
  expect(hits.savedViews.map(({ id }) => id)).not.toContain(saved.id);

  const path = `/issues/${local.identifier}`;
  const copied = await receipt<Awaited<ReturnType<typeof copyIssue>>>(await lead.call(path + "/copy", "POST", {
    teamId: other.id, expectedVersion: updated.version,
  }), 201);
  expect(copied.issue.labels.map(({ id }) => id)).toEqual([workspaceLabel.id]);
  expect(copied.droppedValues).toContainEqual(expect.objectContaining({ field: "labelIds", value: labelId }));

  // A move is reversible, but history must never reveal a private source label.
  const moved = await w.call(path + "/team", "POST", {
    teamId: other.id, expectedVersion: updated.version,
    statusId: other.statuses.find(({ category }) => category === updated.status.category)!.id,
  });
  const movedIssue = await receipt<IssueDetailData>(moved, 200);
  expect(movedIssue.labels.map(({ id }) => id)).toEqual([workspaceLabel.id]);
  const outsideRead = await receipt<IssueDetailData>(await outsider.call(path), 200);
  expect(JSON.stringify(outsideRead)).not.toContain(labelId);
  const movedSearch = await receipt<{ issues: { identifier: string }[] }>(
    await outsider.call("/search?q=Private%20regression%20review"), 200,
  );
  expect(movedSearch.issues.map(({ identifier }) => identifier)).not.toContain(local.identifier);
  const { actionId } = JSON.parse(moved.headers.get("x-vector-undo")!);
  await receipt(await w.call("/issues/undo", "POST", { actionId }), 200);
  const restored = await receipt<IssueDetailData>(await lead.call(path), 200);
  expect(restored.labels).toEqual(updated.labels);

  await w.mutate(`/settings/teams/${team.id}/permissions`, "PUT", {
    settings: "all_members", planning: "all_members",
  });
  expect((await member.call(creation, "POST", { ...input, name: "Member review" })).status).toBe(201);
  expect((await options(member)).teams.find(({ id }) => id === team.id)?.canCreateLabels).toBe(true);
});
