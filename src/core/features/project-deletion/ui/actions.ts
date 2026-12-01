import { z } from 'zod';
import { fetchJson } from '../../../app/api-client';
import { administrationId } from '../../administration/schema';
import { projectRestoredEvent } from './event';

export const deletedProjectsPath = '/api/settings/project-deletions';
const projectReceipt = z.object({ projectId: administrationId });

export async function changeDeletedProject(action: 'restore' | 'undo' | 'purge', projectId: string, deletionId: string) {
  const receipt = await fetchJson(`${deletedProjectsPath}/${projectId}/${action}`, projectReceipt, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ deletionId }),
  });
  if (action !== 'purge') window.dispatchEvent(new CustomEvent(projectRestoredEvent, { detail: receipt.projectId }));
  return receipt;
}
