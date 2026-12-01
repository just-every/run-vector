import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { setupAdministration } from "./administration-fixture";
import { receipt } from "./subissues-fixture";
import { archiveRows, destination, finalBody, freshTarget, httpExport, stageArchive, targetCall, targetSignIn } from "./http-archive-fixture";

it("[ISSUE-014 DATA-005] a native archive restores the complete team label and issue assignment", async () => {
  const w = await setupAdministration();
  const teamId = w.initial.teams[0].id;
  await receipt(await w.call("/setup/complete", "POST", { confirmed: true }), 200);
  await w.mutate(`/settings/teams/${teamId}/privacy`, "PUT", { isPrivate: true });
  const label = await receipt<{ id: string; name: string; color: string }>(
    await w.call(`/settings/teams/${teamId}/labels`, "POST", { name: "Portable team label", color: "#335599" }),
    201,
  );
  const issue = await receipt<{ id: string; identifier: string }>(await w.call("/issues", "POST", {
    title: "Portable label assignment", teamId, labelIds: [label.id],
  }), 201);
  const readLabel = (db: D1Database) => db.prepare("SELECT * FROM labels WHERE id=?").bind(label.id).first();
  const readAssignment = (db: D1Database) => db.prepare(
    "SELECT * FROM issue_labels WHERE issue_id=? AND label_id=?",
  ).bind(issue.id, label.id).first();
  const records = await httpExport(w.call);
  const sourceLabel = await readLabel(env.DB);
  expect(sourceLabel).toMatchObject({ id: label.id, team_id: teamId, name: label.name, color: label.color });
  expect(archiveRows(records, "labels")).toContainEqual(sourceLabel);
  const assignment = await readAssignment(env.DB);
  expect(assignment).not.toBeNull();
  expect(archiveRows(records, "issue_labels")).toContainEqual(assignment);
  const cookie = await freshTarget();
  const job = await stageArchive(records, cookie);
  await receipt(await targetCall(`/api/portability/imports/${job}/finalize`, "POST", finalBody(records), cookie), 200);
  expect(await readLabel(destination.ARCHIVE_TARGET_DB)).toEqual(sourceLabel);
  expect(await readAssignment(destination.ARCHIVE_TARGET_DB)).toEqual(assignment);

  const historical = await targetSignIn();
  const restored = await receipt<{ labels: { id: string; name: string; color: string }[] }>(
    await targetCall(`/api/issues/${issue.identifier}`, "GET", undefined, historical), 200,
  );
  expect(restored.labels).toEqual([{ id: label.id, name: label.name, color: label.color }]);
}, 120_000);
