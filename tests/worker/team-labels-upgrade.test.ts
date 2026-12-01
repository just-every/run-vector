import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { provePopulatedUpgrade } from "./populated-upgrade";
import { roleWorkspace } from "./role-fixture";
import { receipt } from "./subissues-fixture";
import { archiveRows, destination, finalBody, freshTarget, httpExport, stageArchive, targetCall, targetSignIn } from "./http-archive-fixture";

it("[ISSUE-014 DATA-005] the label scope migration preserves workspace labels, project links and indexed issues", async () => {
  await provePopulatedUpgrade("0142_team_labels.sql", undefined, ["labels", "issue_labels", "project_labels"], async () => {
    await env.DB.batch([
      env.DB.prepare("UPDATE labels SET projects_enabled=1 WHERE id=(SELECT id FROM labels ORDER BY id LIMIT 1)"),
      env.DB.prepare(`INSERT INTO project_labels(project_id,label_id,created_at)
        SELECT p.id,l.id,'2026-10-01' FROM projects p JOIN labels l ON l.workspace_id=p.workspace_id
        WHERE l.projects_enabled=1 ORDER BY p.id,l.id LIMIT 1`),
    ]);
  });
});

it("[ISSUE-014 DATA-005] a native archive restores the complete team label and issue assignment", async () => {
  const w = await roleWorkspace();
  await receipt(await w.call("/setup/complete", "POST", { confirmed: true }), 200);
  await w.mutate(`/settings/teams/${w.team.id}/privacy`, "PUT", { isPrivate: true });
  const label = await receipt<{ id: string; name: string; color: string }>(
    await w.call(`/settings/teams/${w.team.id}/labels`, "POST", { name: "Portable team label", color: "#335599" }),
    201,
  );
  const issue = await receipt<{ id: string; identifier: string }>(await w.call("/issues", "POST", {
    title: "Portable label assignment", teamId: w.team.id, labelIds: [label.id],
  }), 201);
  const readLabel = (db: D1Database) => db.prepare(
    "SELECT id,workspace_id,hex(name) AS name_key,color,created_at,updated_at,projects_enabled,team_id,team_label_name FROM labels WHERE id=?",
  ).bind(label.id).first();
  const readAssignment = (db: D1Database) => db.prepare(
    "SELECT * FROM issue_labels WHERE issue_id=? AND label_id=?",
  ).bind(issue.id, label.id).first();
  const records = await httpExport(w.call);
  expect(archiveRows(records, "labels")).toContainEqual(expect.objectContaining({
    id: label.id, team_id: w.team.id, team_label_name: label.name, color: label.color,
  }));
  const assignment = await readAssignment(env.DB);
  expect(assignment).not.toBeNull();
  expect(archiveRows(records, "issue_labels")).toContainEqual(assignment);
  const cookie = await freshTarget();
  const job = await stageArchive(records, cookie);
  await receipt(await targetCall(`/api/portability/imports/${job}/finalize`, "POST", finalBody(records), cookie), 200);
  expect(await readLabel(destination.ARCHIVE_TARGET_DB)).toEqual(await readLabel(env.DB));
  expect(await readAssignment(destination.ARCHIVE_TARGET_DB)).toEqual(assignment);

  const historical = await targetSignIn();
  const restored = await receipt<{ labels: { id: string; name: string; color: string }[] }>(
    await targetCall(`/api/issues/${issue.identifier}`, "GET", undefined, historical), 200,
  );
  expect(restored.labels).toEqual([{ id: label.id, name: label.name, color: label.color }]);
});
