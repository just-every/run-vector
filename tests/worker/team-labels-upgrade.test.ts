import { env } from "cloudflare:workers";
import { it } from "vitest";
import { provePopulatedUpgrade } from "./populated-upgrade";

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
