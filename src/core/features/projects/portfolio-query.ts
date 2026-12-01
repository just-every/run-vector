import { z } from 'zod';
import { administrationId } from '../administration/schema';

const filterId = z.union([z.literal('all'), administrationId]).default('all');
const targetDate = z.union([z.literal(''), z.string().date()]).default('');
const portfolioFields = {
  includeArchived: z.enum(['true', 'false']).default('false'),
  lifecycle: z.enum(['all', 'planned', 'active', 'completed', 'canceled']).default('all'),
  health: z.enum(['all', 'blocked', 'at-risk', 'on-track', 'unknown']).default('all'),
  label: filterId,
  sort: z.enum(['newest', 'priority']).default('newest'),
  lead: filterId,
  team: filterId,
  targetFrom: targetDate,
  targetTo: targetDate,
};
const validRange = (query: { targetFrom: string; targetTo: string }) =>
  !query.targetFrom || !query.targetTo || query.targetFrom <= query.targetTo;
const rangeError = {
  message: 'Target date range must end on or after it starts.',
  path: ['targetTo'],
};

export const projectViewQuery = z.strictObject(portfolioFields).refine(validRange, rangeError);
export type ProjectViewQuery = z.output<typeof projectViewQuery>;

export const projectPortfolioQuery = z.strictObject({
  ...portfolioFields,
  at: z.string().datetime({ offset: true }).optional(),
}).refine(validRange, rangeError);
export type ProjectPortfolioQuery = z.output<typeof projectPortfolioQuery>;

type PortfolioProject = {
  id: string;
  name: string;
  lifecycle: string;
  health: string;
  labels: { id: string }[];
  lead: { id: string };
  teamIds: string[];
  targetDate: string | null;
  priority: string;
};

export function selectPortfolio<T extends PortfolioProject>(projects: T[], query: Omit<ProjectViewQuery, 'includeArchived'>) {
  return projects.filter(project =>
    (query.lifecycle === 'all' || project.lifecycle === query.lifecycle) &&
    (query.health === 'all' || project.health === query.health) &&
    (query.label === 'all' || project.labels.some(label => label.id === query.label)) &&
    (query.lead === 'all' || project.lead.id === query.lead) &&
    (query.team === 'all' || project.teamIds.includes(query.team)) &&
    (!query.targetFrom || (project.targetDate !== null && project.targetDate >= query.targetFrom)) &&
    (!query.targetTo || (project.targetDate !== null && project.targetDate <= query.targetTo)))
    .sort((a,b) => (query.sort === 'priority' ? priorities.indexOf(a.priority)-priorities.indexOf(b.priority) : 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
const priorities = ['urgent','high','medium','low','none'];
