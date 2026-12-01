import { expect, it } from 'vitest';
import { setupAdministration } from './administration-fixture';
import { finalBody, freshTarget, httpExport, stageArchive, targetCall, targetSignIn } from './http-archive-fixture';
import type { ProjectDetail } from '../../src/core/features/projects';

it('[PROJ-016 DATA-001] a named workspace status and its project assignment survive HTTP archive restore', async () => {
  const f = await setupAdministration();
  const input = { name: 'Paused for review', color: '#92400e', category: 'paused', description: 'Review scope.' };
  const { projectStatuses } = await f.mutate('/settings/project-statuses', 'POST', input);
  const status = projectStatuses.find(item => item.name === input.name)!;
  const { projects } = await f.mutate('/settings/projects', 'POST', {
    name: 'Portable project status', leadOperatorId: f.owner, statusId: status.id, targetDate: '2000-01-01',
  });
  const project = projects.find(item => item.statusId === status.id)!;

  const archive = await httpExport(f.call);
  const target = await freshTarget();
  const importId = await stageArchive(archive, target);
  const restored = await targetCall('/api/portability/imports/' + importId + '/finalize', 'POST', finalBody(archive), target);
  expect(restored.status, await restored.clone().text()).toBe(200);
  const owner = await targetSignIn();
  const response = await targetCall('/api/projects/' + project.id, 'GET', undefined, owner);
  expect(response.status, await response.clone().text()).toBe(200);
  expect(await response.json<ProjectDetail>()).toMatchObject({
    status, health: 'none', targetDate: '2000-01-01',
  });
}, 180000);
