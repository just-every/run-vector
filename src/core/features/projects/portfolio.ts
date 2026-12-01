import { z } from 'zod';
import { administrationId } from '../administration/schema';
import { listProjectSummaries } from './service';
import { legacyLifecycles, projectCategories } from './status';
import type { WorkspaceSnapshot } from '../streams';

export const projectStatusFilters = {
  lifecycle: z.enum(['all', ...legacyLifecycles]).default('all'),
  category: z.enum(['all', ...projectCategories]).default('all'),
  status: z.union([z.literal('all'), administrationId]).default('all'),
};

export const projectPortfolioQuery = z.object({
  ...projectStatusFilters,
  at: z.string().datetime({offset:true}).optional(),
  includeArchived: z.enum(['true','false']).default('false'),
  health: z.enum(['all','blocked','at-risk','on-track','unknown']).default('all'),
  label: z.union([z.literal('all'),administrationId]).default('all'),
  sort: z.enum(['newest','priority']).default('newest'),
  lead: z.union([z.literal('all'),administrationId]).default('all'),
  team: z.union([z.literal('all'),administrationId]).default('all'),
  targetFrom: z.union([z.literal(''),z.string().date()]).default(''),
  targetTo: z.union([z.literal(''),z.string().date()]).default(''),
}).strict().refine(query=>!query.targetFrom||!query.targetTo||query.targetFrom<=query.targetTo,{message:'Target date range must end on or after it starts.',path:['targetTo']});
export type ProjectPortfolioQuery = z.output<typeof projectPortfolioQuery>;
export type PortfolioSelection = Omit<ProjectPortfolioQuery, 'at' | 'includeArchived'>;
type PortfolioProject = Pick<ReturnType<typeof listProjectSummaries>[number],
  'id' | 'name' | 'lifecycle' | 'status' | 'health' | 'labels' | 'lead' | 'teamIds' | 'targetDate' | 'priority'>;

export function selectPortfolio<T extends PortfolioProject>(projects: T[], query: PortfolioSelection) {
  return projects.filter(project =>
    (query.lifecycle === 'all' || project.lifecycle === query.lifecycle) &&
    (query.category === 'all' || project.status.category === query.category) &&
    (query.status === 'all' || project.status.id === query.status) &&
    (query.health === 'all' || project.health === query.health) &&
    (query.label === 'all' || project.labels.some(label => label.id === query.label)) &&
    (query.lead === 'all' || project.lead.id === query.lead) &&
    (query.team === 'all' || project.teamIds.includes(query.team)) &&
    (!query.targetFrom || (project.targetDate !== null && project.targetDate >= query.targetFrom)) &&
    (!query.targetTo || (project.targetDate !== null && project.targetDate <= query.targetTo)))
    .sort((a,b) => (query.sort === 'priority' ? priorities.indexOf(a.priority)-priorities.indexOf(b.priority) : 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
const priorities = ['urgent','high','medium','low','none'];
export function portfolioCounts(projects: PortfolioProject[]) {
  return projects.reduce<Record<string,number>>((counts,project) => {
    if(project.health !== 'none') counts[project.health]=(counts[project.health]??0)+1;
    counts[project.lifecycle]=(counts[project.lifecycle]??0)+1;
    return counts;
  },{});
}
export function readPortfolio(snapshot: WorkspaceSnapshot, query: ProjectPortfolioQuery) {
  const now = query.at ? new Date(query.at) : new Date();
  const projects = selectPortfolio(listProjectSummaries(snapshot,now,query.includeArchived==='true'),query);
  return {
    generatedAt: now.toISOString(), counts: portfolioCounts(projects),
    statusCounts: projectStatusCounts(projects, 'id'), categoryCounts: projectStatusCounts(projects, 'category'),
    projects,
  };
}

export function projectStatusCounts(projects: PortfolioProject[], key: 'id' | 'category') {
  return projects.reduce<Record<string, number>>((counts, { status }) => {
    const value = status[key];
    counts[value] = (counts[value] ?? 0) + 1;
    return counts;
  }, {});
}
