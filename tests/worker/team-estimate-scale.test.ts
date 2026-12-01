import { expect, it } from 'vitest';
import type { Administration } from '../../src/core/features/administration/schema';
import { roleWorkspace, snapshot } from './role-fixture';

it('[TEAM-005 ROLE-009] team settings authority controls estimate scales and the directory respects private team access', async () => {
  const w = await roleWorkspace();
  const path = '/settings/teams/' + w.team.id;
  const viewer = await w.fresh('member');
  expect((await w.call('/settings/operators/' + viewer.id + '/role', 'PATCH', { role: 'viewer', teamIds: [] })).status).toBe(200);

  for (const settings of ['team_owners', 'all_members']) {
    expect((await w.call(path + '/permissions', 'PUT', { settings, planning: 'all_members' })).status).toBe(200);
    for (const actor of [w.people.owner, w.admin, w.lead, w.member, w.guest, viewer]) {
      const allowed = actor !== w.guest && actor !== viewer && (actor !== w.member || settings === 'all_members');
      const tables = ['teams', 'audit_records', 'administration_audit_details'];
      const before = allowed ? null : await snapshot(tables);
      const updated = await actor.call(path, 'PATCH', { estimateScale: 'tshirt' });
      expect(updated.status).toBe(allowed ? 200 : 403);
      if (allowed) {
        const { teams } = await updated.json() as Administration;
        expect(teams.find(t => t.id === w.team.id)?.estimateScale).toBe('tshirt');
        expect((await w.call(path, 'PATCH', { estimateScale: 'points' })).status).toBe(200);
      } else {
        expect(await snapshot(tables)).toEqual(before);
      }
    }
  }

  const created = await w.call('/settings/teams', 'POST', { name: 'Private estimates', identifierPrefix: 'SIZE', isPrivate: true });
  expect(created.status).toBe(200);
  const privateTeam = (await created.json() as Administration).teams.find(t => t.identifierPrefix === 'SIZE')!;
  expect(privateTeam.estimateScale).toBe('points');
  const directory = await w.admin.call('/settings/administration');
  expect(directory.status).toBe(200);
  expect((await directory.json() as Administration).teams.find(t => t.id === privateTeam.id))
    .toMatchObject({ canRead: false, estimateScale: null });
});
