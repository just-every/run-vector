import type { ProjectDetail } from "./service";
import { projectHealthLabels, projectUpdateBodyLimit, type ProjectUpdate } from "./update-schema";

export async function buildProjectUpdateDraft(
  db: D1Database,
  project: ProjectDetail,
  latest: ProjectUpdate | undefined,
  createdAt: string,
  audience: string,
  at: Date,
) {
  const since = latest?.createdAt ?? createdAt;
  const window = [since, at.toISOString()];
  const [scope, completed, moved] = await db.batch<{ direction?: string; n?: number; id?: string }>([
    db.prepare(`SELECT e.direction AS direction,count(DISTINCT e.identifier) AS n
      FROM project_membership_events e
      WHERE e.project_id=? AND e.occurred_at>? AND e.occurred_at<=? AND (
        EXISTS(SELECT 1 FROM issues i JOIN teams t ON t.id=i.team_id WHERE i.identifier=e.identifier
          AND (t.is_private=0 OR i.project_id=e.project_id OR t.id IN(SELECT value FROM json_each(?))))
        OR EXISTS(SELECT 1 FROM issue_deletions d JOIN teams t ON t.id=d.team_id WHERE d.identifier=e.identifier
          AND (t.is_private=0 OR t.id IN(SELECT value FROM json_each(?))))
      ) GROUP BY e.direction`).bind(project.id, ...window, audience, audience),
    db.prepare(`SELECT count(*) AS n FROM issues i JOIN workflow_statuses s ON s.id=i.status_id
      WHERE i.project_id=? AND s.category='completed' AND (
        (i.created_at>? AND i.created_at<=?) OR EXISTS(SELECT 1 FROM issue_activity a
          JOIN workflow_statuses next ON next.id=json_extract(a.next_value_json,'$.statusId')
          LEFT JOIN workflow_statuses old ON old.id=json_extract(a.previous_value_json,'$.statusId')
          WHERE a.issue_id=i.id AND a.created_at>? AND a.created_at<=?
            AND next.category='completed' AND old.category IS NOT 'completed')
      )`).bind(project.id, ...window, ...window),
    db.prepare(`SELECT DISTINCT json_extract(next_value_json,'$.id') AS id FROM project_activity
      WHERE project_id=? AND kind='project.milestone_updated' AND created_at>? AND created_at<=?
        AND json_extract(next_value_json,'$.targetDate')>json_extract(previous_value_json,'$.targetDate')`)
      .bind(project.id, ...window),
  ]);
  const count = (direction: string) => scope.results.find(row => row.direction === direction)?.n ?? 0;
  const movedIds = new Set(moved.results.map(row => row.id));
  const slipped = project.milestones.filter(milestone =>
    !milestone.completed && (milestone.slipped || movedIds.has(milestone.id)));
  const milestoneLines = slipped.slice(0, 20).map(milestone => {
    const name = milestone.name.replace(/[\\`*_{}[\]()<>#+.!|]/g, "\\$&").replace(/\s+/g, " ");
    return `- ${name}${milestone.targetDate ? ` (target ${milestone.targetDate})` : ""}`;
  });
  if (slipped.length > milestoneLines.length) milestoneLines.push(`- ${slipped.length - milestoneLines.length} more`);
  const body = [
    `**Computed health** — ${projectHealthLabels[project.health]}`,
    "",
    `**Progress ${latest ? "since the last update" : "since project creation"}**`,
    "",
    `- ${project.progress.completed} of ${project.progress.total} issues complete`,
    `- ${completed.results[0]?.n ?? 0} newly completed`,
    `- Scope changes: ${count("added")} added, ${count("removed")} removed`,
    "",
    "**Slipped milestones**",
    "",
    ...(milestoneLines.length ? milestoneLines : ["- None"]),
  ].join("\n");
  return { body: body.slice(0, projectUpdateBodyLimit), audience };
}
