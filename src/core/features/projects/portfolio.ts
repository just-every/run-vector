import { listProjectSummaries, type ProjectSummary } from './service';
import type { WorkspaceSnapshot } from '../streams';
import { selectPortfolio, type ProjectPortfolioQuery } from './portfolio-query';

export { projectPortfolioQuery, type ProjectPortfolioQuery } from './portfolio-query';
export function portfolioCounts(projects: ProjectSummary[]) {
  return projects.reduce<Record<string,number>>((counts,project) => {
    if(project.health !== 'none') counts[project.health]=(counts[project.health]??0)+1;
    counts[project.lifecycle]=(counts[project.lifecycle]??0)+1;
    return counts;
  },{});
}
export function readPortfolio(snapshot: WorkspaceSnapshot, query: ProjectPortfolioQuery) {
  const now = query.at ? new Date(query.at) : new Date();
  const projects = selectPortfolio(listProjectSummaries(snapshot,now,query.includeArchived==='true'),query);
  return {generatedAt:now.toISOString(), counts:portfolioCounts(projects), projects};
}
