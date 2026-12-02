import { z } from 'zod';
import { workflowCategory } from '../../../administration/schema';
import { stableImportId } from '../ids';
import type { ImportActor } from '../authority';
import { gid, list, object, type SourceRecord } from './source';
import type { Reconciliation } from './receipt';

export type Cell = string | number | null;
export type Writes = Map<string, { columns: string; rows: Cell[][] }>;
export function add(writes: Writes, table: string, columns: string, ...values: Cell[]) {
  const found = writes.get(table);
  if (found) {
    if (found.columns !== columns) throw Error('Inconsistent Asana write columns');
    found.rows.push(values);
  } else writes.set(table, { columns, rows: [values] });
}
export function text(value: unknown, max: number, nonempty = false) {
  return typeof value === 'string' && value.length <= max && !value.includes('\0') && (!nonempty || value.trim()) ? value : undefined;
}
export const date = (value: unknown) => z.iso.date().safeParse(value).data ?? null;
const instant = z.iso.datetime({ offset: true });
export function time(value: unknown): string | null {
  if (!instant.safeParse(value).success || typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return null;
  return new Date(value).toISOString();
}

type ExistingPerson = { id: string; email: string; name: string; role: string; status: string | null; workspace_id: string | null };
export type Destination = {
  people: Map<string, ExistingPerson>;
  teams: Set<string>;
  prefixes: Set<string>;
  projects: Set<string>;
};
export type ImportState = {
  actor: ImportActor;
  source: string;
  at: string;
  destination: Destination;
  report: Reconciliation;
  writes: Writes;
  id: (kind: string, gid: string) => string;
};
export function importState(actor: ImportActor, workspace: string, at: string, destination: Destination, report: Reconciliation): ImportState {
  const source = 'asana-' + workspace;
  return { actor, source, at, destination, report, writes: new Map(), id: (kind, gid) => stableImportId(actor.workspace, source, gid, kind) };
}
export async function readDestination(db: D1Database, workspace: string): Promise<Destination> {
  const [people, teams, projects, sequences] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT COALESCE(o.id,a.id) AS id, a.email, o.name, o.role, a.status, o.workspace_id
      FROM oa_operators a LEFT JOIN vector_auth_operators m ON m.auth_id=a.id LEFT JOIN operators o ON o.id=m.operator_id
      UNION ALL SELECT o.id, o.email, o.name, o.role, NULL, o.workspace_id FROM operators o
      WHERE NOT EXISTS(SELECT 1 FROM vector_auth_operators m WHERE m.operator_id=o.id)`),
    db.prepare('SELECT name, identifier_prefix FROM teams WHERE workspace_id=?').bind(workspace),
    db.prepare('SELECT name FROM projects WHERE workspace_id=?').bind(workspace),
    db.prepare('SELECT identifier_prefix FROM issue_prefix_sequences WHERE workspace_id=?').bind(workspace),
  ]);
  return {
    people: new Map(people.results.map(row => [String(row.email).toLowerCase(), row as unknown as ExistingPerson])),
    teams: new Set(teams.results.map(row => String(row.name))),
    prefixes: new Set([...teams.results, ...sequences.results].map(row => String(row.identifier_prefix).toUpperCase())),
    projects: new Set(projects.results.map(row => String(row.name))),
  };
}

export type Person = { id: string };
const emailOf = (user: ReturnType<typeof object>) =>
  typeof user?.email === 'string' ? z.email().safeParse(user.email.toLowerCase()).data : undefined;

function conflictingIdentities(rows: SourceRecord[]) {
  const byGid = new Map<string, Set<string>>();
  const byEmail = new Map<string, Set<string>>();
  for (const row of rows) {
    const user = object(row.user), sourceId = gid(user), email = emailOf(user);
    if (!sourceId) continue;
    if (!byGid.has(sourceId)) byGid.set(sourceId, new Set());
    byGid.get(sourceId)!.add(row.gid);
    if (!email) continue;
    if (!byEmail.has(email)) byEmail.set(email, new Set());
    byEmail.get(email)!.add(sourceId);
  }
  return { byGid, byEmail };
}
export function planPeople(state: ImportState, rows: SourceRecord[]) {
  const { actor, report, writes, at, destination, id } = state;
  const people = new Map<string, Person>();
  const { byGid, byEmail } = conflictingIdentities(rows);
  const seen = new Set<string>();
  for (const row of rows) {
    const user = object(row.user);
    const sourceId = gid(user);
    const name = text(user?.name, 200, true);
    const email = emailOf(user);
    const existing = email && destination.people.get(email);
    const role = row.is_admin === true ? 'admin' : 'member';
    const reason = seen.has(row.gid) || (sourceId && people.has(sourceId)) ? 'duplicate_membership'
      : sourceId && (byGid.get(sourceId)!.size > 1 || email && byEmail.get(email)!.size > 1) ? 'conflicting_source_identity'
      : row.is_active !== true ? 'inactive_or_unverified_membership'
      : row.is_guest !== false || row.is_admin === undefined || typeof row.is_admin !== 'boolean' ? 'guest_or_unverified_access'
      : !sourceId || !name || !email ? 'missing_or_invalid_identity'
      : existing && (existing.id !== actor.id || existing.status !== 'active' || existing.workspace_id !== actor.workspace)
        ? 'email_already_present_requires_owner_review' : undefined;
    seen.add(row.gid);
    report.record('people', row.gid, reason, Boolean(existing));
    if (reason || !sourceId || !email || !name) continue;
    const operator = existing ? actor.id : id('operator', sourceId);
    people.set(sourceId, { id: operator });
    if (existing) {
      if (existing.name !== name) report.difference('people', row.gid, 'name', 'kept_current_installation_owner_name');
      report.defaults('people', row.gid, 'role', 'kept_current_installation_owner_role');
    } else {
      add(writes, 'operators', 'id,workspace_id,name,email,role,created_at,updated_at', operator, actor.workspace, name, email, role, at, at);
      add(writes, 'notification_preferences', 'operator_id,email_enabled', operator, 0);
      report.defaults('people', row.gid, 'email_preferences', 'email_off_source_preferences_unavailable');
      destination.people.set(email, { id: operator, name, email, role, status: 'active', workspace_id: actor.workspace });
    }
    report.unknown('people', row.gid, row, 'gid resource_type workspace user is_active is_admin is_guest');
    report.unknown('people', row.gid, user!, 'gid resource_type name email');
  }
  return people;
}

export type Team = { id: string; prefix: string; statuses: Record<string, string> };
export function planTeams(state: ImportState, rows: SourceRecord[], people: Map<string, Person>) {
  const { actor, report, writes, at, destination, id } = state;
  const teams = new Map<string, Team>();
  const seen = new Set<string>();
  let prefixNumber = 0;
  for (const row of rows) {
    const name = text(row.name, 120, true);
    const members = list(row, 'members');
    const reason = seen.has(row.gid) ? 'duplicate_resource'
      : row.visibility !== 'public' ? 'team_visibility_cannot_be_preserved'
      : !Array.isArray(row.members) ? 'team_members_not_exported'
      : !name ? 'missing_or_invalid_name' : destination.teams.has(name) ? 'destination_team_name_in_use' : undefined;
    seen.add(row.gid);
    report.record('teams', row.gid, reason);
    const teamId = id('team', row.gid);
    const memberIds = new Set<string>();
    for (const [index, member] of members.entries()) {
      const sourceId = gid(member);
      const operator = sourceId && people.get(sourceId);
      const membership = row.gid + ':' + (sourceId ?? index + 1);
      const omitted = reason ? 'team_not_carried' : !operator ? 'person_not_carried'
        : memberIds.has(operator.id) ? 'duplicate_membership' : undefined;
      report.record('teamMemberships', membership, omitted);
      if (omitted || !operator) continue;
      memberIds.add(operator.id);
      add(writes, 'team_members', 'team_id,operator_id,role,created_at,updated_at', teamId, operator.id,
        operator.id === actor.id ? 'owner' : 'member', at, at);
    }
    if (reason || !name) continue;
    destination.teams.add(name);
    let prefix: string;
    do {
      prefix = 'AS' + (++prefixNumber).toString(26).replace(/[0-9a-p]/g, digit =>
        String.fromCharCode(65 + parseInt(digit, 26)));
    } while (destination.prefixes.has(prefix));
    destination.prefixes.add(prefix);
    // Vector prefix settings require an initial team owner.
    if (!memberIds.has(actor.id)) {
      add(writes, 'team_members', 'team_id,operator_id,role,created_at,updated_at', teamId, actor.id, 'owner', at, at);
      report.defaults('teams', row.gid, 'team_owner', 'installation_owner_added_to_manage_team');
    }
    report.defaults('teams', row.gid, 'team_roles', 'resource_export_has_no_team_roles');
    add(writes, 'teams', 'id,workspace_id,name,identifier_prefix,created_at,updated_at', teamId, actor.workspace, name, prefix, at, at);
    const statuses: Record<string, string> = {};
    for (const [position, category] of workflowCategory.options.entries()) {
      const statusId = id('workflow-' + category, row.gid);
      statuses[category] = statusId;
      add(writes, 'workflow_statuses', 'id,team_id,name,category,position,created_at,updated_at', statusId,
        teamId, category[0].toUpperCase() + category.slice(1), category, position, at, at);
    }
    teams.set(row.gid, { id: teamId, prefix, statuses });
    report.unknown('teams', row.gid, row, 'gid resource_type name organization members visibility');
  }
  return teams;
}

export type Project = { id: string; team: Team };
export function planProjects(state: ImportState, rows: SourceRecord[], people: Map<string, Person>, teams: Map<string, Team>) {
  const { actor, report, writes, at, destination, id } = state;
  const projects = new Map<string, Project>();
  const seen = new Set<string>();
  for (const row of rows) {
    const teamGid = gid(row.team);
    const team = teamGid ? teams.get(teamGid) : undefined;
    const name = text(row.name, 120, true);
    const description = row.notes == null ? '' : text(row.notes, 100000);
    const reason = seen.has(row.gid) ? 'duplicate_resource'
      : row.privacy_setting !== 'public_to_workspace' ? 'project_visibility_cannot_be_preserved'
      : !team ? 'team_not_carried'
      : !name || description === undefined ? 'name_or_notes_outside_vector_bounds'
      : typeof row.archived !== 'boolean' ? 'archive_state_not_exported'
      : destination.projects.has(name) ? 'destination_project_name_in_use' : undefined;
    seen.add(row.gid);
    report.record('projects', row.gid, reason);
    const members = list(row, 'members');
    for (const [index, member] of members.entries())
      report.record('projectMemberships', row.gid + ':' + (gid(member) ?? index + 1), reason ? 'project_not_carried' : 'project_membership_has_no_equivalent');
    if (reason || !team || !name || description === undefined) continue;
    const projectId = id('project', row.gid);
    const ownerGid = gid(row.owner);
    const owner = ownerGid ? people.get(ownerGid) : undefined;
    const createdAt = time(row.created_at) ?? at;
    const updatedAt = time(row.modified_at) ?? createdAt;
    const completed = time(row.completed_at);
    const start = date(row.start_on), due = date(row.due_on);
    const datesConsistent = !start || !due || start <= due;
    if (!owner) report.defaults('projects', row.gid, 'owner', 'installation_owner_required_as_lead');
    if (!time(row.created_at)) report.difference('projects', row.gid, 'created_at', 'used_import_time');
    if (!time(row.modified_at)) report.difference('projects', row.gid, 'modified_at', 'used_created_time');
    if (row.start_on && (!start || !datesConsistent)) report.difference('projects', row.gid, 'start_on', 'invalid_or_after_due_date');
    if (row.due_on && !due) report.difference('projects', row.gid, 'due_on', 'invalid_date');
    if (row.archived) report.difference('projects', row.gid, 'archived_at', 'export_has_no_archive_time_used_modified_time');
    if (row.completed_at) report.difference('projects', row.gid, 'completed_at', 'vector_keeps_lifecycle_without_source_completion_time');
    add(writes, 'projects', 'id,workspace_id,name,description,lead_operator_id,start_date,target_date,lifecycle,archived_at,created_at,updated_at',
      projectId, actor.workspace, name, description, owner?.id ?? actor.id, datesConsistent ? start : null, due,
      completed ? 'completed' : 'active', row.archived ? updatedAt : null, createdAt, updatedAt);
    destination.projects.add(name);
    projects.set(row.gid, { id: projectId, team });
    report.unknown('projects', row.gid, row, 'gid resource_type workspace team name notes owner start_on due_on archived created_at modified_at completed_at privacy_setting members');
  }
  return projects;
}
