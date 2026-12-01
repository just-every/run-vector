import { projectCategories, projectCategoryNames, type ProjectStatus } from '../status';

export function ProjectStatusOptions({ statuses }: { statuses: ProjectStatus[] }) {
  return projectCategories.map(category => <optgroup key={category} label={projectCategoryNames[category]}>
    {statuses.filter(status => status.category === category).map(status =>
      <option key={status.id} value={status.id}>{status.name}</option>)}
  </optgroup>);
}

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return <span className="project-lifecycle" title={status.description || undefined}>
    <span className="project-status-dot" style={{ backgroundColor: status.color }} aria-hidden="true" />
    {status.name}
  </span>;
}
