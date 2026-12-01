import type { ProjectHealthData, ProjectSummaryData } from './data'

import type { PortfolioSelection } from '../portfolio';

export type PortfolioFilters = Omit<PortfolioSelection, 'sort'> & { includeArchived: boolean };

export const defaultPortfolioFilters: PortfolioFilters = {
  lifecycle: 'all',
  category: 'all',
  status: 'all',
  health: 'all',
  includeArchived: false,
  label: 'all',
  lead: 'all',
  team: 'all',
  targetFrom: '',
  targetTo: '',
}

export function portfolioMetrics(projects: ProjectSummaryData[]) {
  return {
    total: projects.length,
    blocked: projects.filter((project) => project.health === 'blocked').length,
    atRisk: projects.filter((project) => project.health === 'at-risk').length,
    onTrack: projects.filter((project) => project.health === 'on-track').length,
    unknown: projects.filter((project) => project.health === 'unknown').length,
  }
}

export function activeHealthLabel(health: ProjectHealthData) {
  if (health === 'blocked') return 'Blocked'
  if (health === 'at-risk') return 'At risk'
  if (health === 'on-track') return 'On track'
  if (health === 'unknown') return 'Unknown'
  return null
}

export function lifecycleLabel(lifecycle: string) {
  return lifecycle
    .replace(/(^|[-_\s])\p{L}/gu, (letter) => letter.toUpperCase())
    .replaceAll('-', ' ')
}

export function projectProgressLabel(project: ProjectSummaryData) {
  return project.progress.percentage === null
    ? 'No countable issues'
    : `${project.progress.completed}/${project.progress.total} complete · ${project.progress.percentage}%`
}

