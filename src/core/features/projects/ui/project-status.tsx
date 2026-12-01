import { projectCategories, projectCategoryNames, projectStatusLabel, type ProjectStatus } from '../status';

export function ProjectStatusOptions({ statuses, counts }: { statuses: ProjectStatus[]; counts?: Record<string, number> }) {
  return projectCategories.map(category => <optgroup key={category} label={projectCategoryNames[category]}>
    {statuses.filter(status => status.category === category).map(status =>
      <option key={status.id} value={status.id}>{counts ? `${status.name} (${counts[status.id] ?? 0})` : status.name}</option>)}
  </optgroup>);
}

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return <span className="project-lifecycle" title={status.description || undefined}>
    <span className="project-status-dot" style={{ backgroundColor: status.color }} aria-hidden="true" />
    {projectStatusLabel(status)}
  </span>;
}
