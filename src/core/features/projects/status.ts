import { z } from 'zod';
import { projectColor } from './appearance';

export const projectCategories = ['backlog', 'planned', 'started', 'paused', 'completed', 'canceled'] as const;
export const projectCategory = z.enum(projectCategories);
export type ProjectCategory = z.infer<typeof projectCategory>;

export const projectCategoryNames: Record<ProjectCategory, string> = {
  backlog: 'Backlog', planned: 'Planned', started: 'Started',
  paused: 'Paused', completed: 'Completed', canceled: 'Canceled',
};

export const projectStatusFields = z.object({
  name: z.string().trim().min(1).max(120),
  color: projectColor,
  description: z.string().trim().max(1000),
}).strict();

export const projectStatus = projectStatusFields.extend({
  id: z.string(),
  category: projectCategory,
  position: z.number().int().nonnegative(),
});
export type ProjectStatus = z.infer<typeof projectStatus>;

export function projectStatusLabel({ name, category }: Pick<ProjectStatus, 'name' | 'category'>) {
  return category === 'paused' && name !== projectCategoryNames.paused ? `${name} (Paused)` : name;
}

export const legacyLifecycles = ['planned', 'active', 'completed', 'canceled'] as const;
type LegacyLifecycle = typeof legacyLifecycles[number];
export function legacyLifecycle(category: ProjectCategory): LegacyLifecycle {
  if (category === 'started') return 'active';
  if (category === 'completed' || category === 'canceled') return category;
  return 'planned';
}
export function categoryForLifecycle(lifecycle: string): ProjectCategory {
  return projectCategory.parse(lifecycle === 'active' ? 'started' : lifecycle);
}
