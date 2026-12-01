/** Resolve a project's workspace status, including rows written by lifecycle-only source. */
export const projectStatusJoin = `LEFT JOIN project_statuses s ON s.workspace_id=p.workspace_id AND s.id=coalesce(p.status_id,(
  SELECT id FROM project_statuses WHERE workspace_id=p.workspace_id
  AND category=CASE p.lifecycle WHEN 'active' THEN 'started' ELSE p.lifecycle END ORDER BY position,id LIMIT 1
))`;
