import { z } from 'zod';
import { fetchJson } from '../../../app/api-client';
import { administrationId } from '../../administration/schema';

export const deletedProjectsPath = '/api/settings/project-deletions';
const projectReceipt = z.object({ projectId: administrationId });

export function changeDeletedProject(action: 'restore' | 'undo' | 'purge', projectId: string, deletionId: string) {
  return fetchJson(`${deletedProjectsPath}/${projectId}/${action}`, projectReceipt, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deletionId }),
  });
}
