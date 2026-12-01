import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { deletedProjectsSchema, projectUndoReceiptSchema } from '../../src/core/features/project-deletion/schema';
import { setupAdministration } from './administration-fixture';
import { archiveRows, destination, finalBody, freshTarget, httpExport, stageArchive, targetCall, targetSignIn } from './http-archive-fixture';

it('[PROJ-017 DATA-001 DATA-005] a portable archive retains a deleted project and its recoverable memberships', { timeout: 180_000 }, async () => {
  const f = await setupAdministration();
  const trash = '/settings/project-deletions';
  const name = 'Portable recoverable project';
  const { projects } = await f.mutate('/settings/projects', 'POST', { name, leadOperatorId: f.owner });
  const project = projects.find(entry => entry.name === name)!;
  const path = '/projects/' + project.id;
  const milestoneResult = await f.call('/settings' + path + '/milestones', 'POST', { name: 'Portable milestone' });
  expect(milestoneResult.status, await milestoneResult.clone().text()).toBe(200);
  const { milestones: [milestone] } = await milestoneResult.json() as { milestones: { id: string }[] };
  const issue = await f.create({ projectId: project.id, milestoneId: milestone.id });
  expect((await f.call(trash + '/retention', 'PUT', { days: 14 })).status).toBe(200);
  const deleted = await f.call('/settings' + path, 'DELETE');
  expect(deleted.status, await deleted.clone().text()).toBe(200);
  const receipt = projectUndoReceiptSchema.parse((await deleted.json() as { undo: unknown }).undo);

  const readRecovery = async (db: D1Database) => Promise.all([
    db.prepare('SELECT project_id,deletion_id,actor_id,deleted_at,purge_at,team_ids_json FROM project_deletions WHERE project_id=?').bind(project.id).first(),
    db.prepare('SELECT * FROM project_deleted_memberships WHERE issue_id=?').bind(issue.id).first(),
  ]);
  const [deletion, membership] = await readRecovery(env.DB);
  expect(deletion).toMatchObject({ project_id: project.id, deletion_id: receipt.deletionId });
  expect(membership).toEqual({ issue_id: issue.id, project_id: project.id, milestone_id: milestone.id });

  const records = await httpExport(f.call);
  const exported = archiveRows(records, 'project_deletions');
  expect(exported.some(row => Object.hasOwn(row, 'session_hash'))).toBe(false);
  expect(exported).toEqual([deletion]);
  expect(archiveRows(records, 'project_deleted_memberships')).toEqual([membership]);
  const bootstrap = await freshTarget();
  const job = await stageArchive(records, bootstrap);
  const finalized = await targetCall(`/api/portability/imports/${job}/finalize`, 'POST', finalBody(records), bootstrap);
  expect(finalized.status, await finalized.clone().text()).toBe(200);
  const historical = await targetSignIn();
  const call = (path: string, method = 'GET', body?: unknown) => targetCall('/api' + path, method, body, historical);
  expect(await readRecovery(destination.ARCHIVE_TARGET_DB)).toEqual([deletion, membership]);
  expect(await destination.ARCHIVE_TARGET_DB.prepare('SELECT session_hash FROM project_deletions WHERE project_id=?').bind(project.id).first()).toEqual({ session_hash: null });
  expect((await call(path)).status).toBe(404);
  const recent = await call(trash);
  expect(recent.status).toBe(200);
  expect(deletedProjectsSchema.parse(await recent.json())).toMatchObject({ days: 14, projects: [{ id: project.id, deletionId: receipt.deletionId, purgeAt: deletion!.purge_at }] });
  const recovery = `${trash}/${project.id}`;
  const version = { deletionId: receipt.deletionId };
  expect((await call(recovery + '/undo', 'POST', version)).status).toBe(403);
  const restored = await call(recovery + '/restore', 'POST', version);
  expect(restored.status, await restored.clone().text()).toBe(200);
  const detail = await call(path);
  expect(detail.status).toBe(200);
  expect(await detail.json()).toMatchObject({ id: project.id, milestones: [{ id: milestone.id }], issues: [{ id: issue.id }] });
  const restoredIssue = await call('/issues/' + issue.identifier);
  expect(restoredIssue.status).toBe(200);
  expect(await restoredIssue.json()).toMatchObject({ project: { id: project.id }, milestoneId: milestone.id });
});
