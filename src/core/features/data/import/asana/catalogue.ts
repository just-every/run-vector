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

type ExistingPerson = { id: string | null; email: string; name: string | null; status: string | null };
export type Destination = {
  people: Map<string, ExistingPerson>;
  timezone: string;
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
export type StoredReceipt = { file_digest: string; receipt_json: string };
export function receiptStatement(db: D1Database, workspace: string, sourceWorkspace: string) {
  return db.prepare('SELECT file_digest, receipt_json FROM vector_asana_imports WHERE workspace_id=? AND source_workspace=?')
    .bind(workspace, sourceWorkspace);
}

export async function readDestination(db: D1Database, workspace: string, emails: string[], sourceWorkspace: string) {
  const [receipt, people, settings, teams, projects, sequences] = await db.batch<Record<string, unknown>>([
    receiptStatement(db, workspace, sourceWorkspace),
    // Email uniqueness is installation-wide. Only inspect submitted addresses.
    // Project identity details exclusively from the admitted workspace.
    db.prepare(`SELECT e.value AS email, o.id, o.name, CASE WHEN o.id IS NOT NULL THEN a.status END AS status
      FROM json_each(?) e LEFT JOIN oa_operators a ON a.email=e.value
      LEFT JOIN vector_auth_operators m ON m.auth_id=a.id
      LEFT JOIN operators o ON o.id=m.operator_id AND o.workspace_id=?
      WHERE a.id IS NOT NULL OR EXISTS (SELECT 1 FROM main.operators reserved WHERE reserved.email=e.value COLLATE NOCASE)`)
      .bind(JSON.stringify([...new Set(emails)]), workspace),
    db.prepare('SELECT timezone FROM workspace_settings WHERE id=?').bind(workspace),
    db.prepare('SELECT name, identifier_prefix FROM teams WHERE workspace_id=?').bind(workspace),
    db.prepare('SELECT name FROM projects WHERE workspace_id=?').bind(workspace),
    db.prepare('SELECT identifier_prefix FROM issue_prefix_sequences WHERE workspace_id=?').bind(workspace),
  ]);
  return {
    stored: receipt.results[0] as StoredReceipt | undefined,
    timezone: String(settings.results[0].timezone),
    people: new Map(people.results.map(row => [String(row.email).toLowerCase(), row as unknown as ExistingPerson])),
    teams: new Set(teams.results.map(row => String(row.name))),
    prefixes: new Set([...teams.results, ...sequences.results].map(row => String(row.identifier_prefix).toUpperCase())),
    projects: new Set(projects.results.map(row => String(row.name))),
  };
}

export type Person = { id: string };
const emailOf = (user: ReturnType<typeof object>) =>
  typeof user?.email === 'string' ? z.email().safeParse(user.email.toLowerCase()).data : undefined;

function conflictingIdentities(rows: SourceRecord[], joined: Map<string, string>) {
  const byGid = new Map<string, Set<string>>();
  const byEmail = new Map<string, Set<string>>();
  for (const row of rows) {
    const user = object(row.user), sourceId = gid(user), email = joined.get(row.gid) ?? emailOf(user);
    if (!sourceId) continue;
    if (!byGid.has(sourceId)) byGid.set(sourceId, new Set());
    byGid.get(sourceId)!.add(row.gid);
    if (!email) continue;
    if (!byEmail.has(email)) byEmail.set(email, new Set());
    byEmail.get(email)!.add(sourceId);
  }
  return { byGid, byEmail };
}
export function planPeople(state: ImportState, rows: SourceRecord[], joined: Map<string, string>) {
  const { actor, report, writes, at, destination, id } = state;
  const people = new Map<string, Person>();
  const { byGid, byEmail } = conflictingIdentities(rows, joined);
  const seen = new Set<string>();
  for (const row of rows) {
    const user = object(row.user);
    const sourceId = gid(user);
    const name = text(user?.name, 200, true);
    const email = joined.get(row.gid);
    const existing = email && destination.people.get(email);
    const role = row.is_view_only === true ? 'viewer' : row.is_admin === true ? 'admin' : 'member';
    const reason = seen.has(row.gid) || (sourceId && people.has(sourceId)) ? 'duplicate_membership'
      : sourceId && (byGid.get(sourceId)!.size > 1 || email && byEmail.get(email)!.size > 1) ? 'conflicting_source_identity'
      : row.is_active !== true ? 'inactive_or_unverified_membership'
      : row.is_guest !== false || typeof row.is_admin !== 'boolean' || typeof row.is_view_only !== 'boolean' || row.is_view_only && row.is_admin ? 'guest_or_unverified_access'
      : !email ? 'joined_identity_not_confirmed'
      : !sourceId || !name ? 'missing_or_invalid_identity'
      : existing && (existing.id !== actor.id || existing.status !== 'active')
        ? 'email_already_present_requires_owner_review' : undefined;
    seen.add(row.gid);
    report.record('people', row.gid, reason, Boolean(existing));
    report.unknown('people', row.gid, row, 'gid resource_type workspace user is_active is_admin is_guest is_view_only', reason);
    if (user) report.unknown('people', row.gid, user, 'gid resource_type name email', reason);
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
    }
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
    report.unknown('teams', row.gid, row, 'gid resource_type name organization members visibility', reason);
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
  }
  return teams;
}

export type Project = { id: string; team: Team };
export function planProjects(state: ImportState, rows: SourceRecord[], people: Map<string, Person>, teams: Map<string, Team>, editable: Set<string>) {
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
      : !editable.has(row.gid) || !['editor', 'admin'].includes(String(row.default_access_level)) ? 'project_edit_access_unverified_or_restricted'
      : !team ? 'team_not_carried'
      : !name || description === undefined ? 'name_or_notes_outside_vector_bounds'
      : typeof row.archived !== 'boolean' ? 'archive_state_not_exported'
      : destination.projects.has(name) ? 'destination_project_name_in_use' : undefined;
    seen.add(row.gid);
    report.record('projects', row.gid, reason);
    report.unknown('projects', row.gid, row, 'gid resource_type workspace team name notes owner start_on due_on archived created_at modified_at completed completed_at privacy_setting default_access_level members followers', reason);
    const members = list(row, 'members');
    for (const [index, member] of members.entries())
      report.record('projectMemberships', row.gid + ':' + (gid(member) ?? index + 1), reason ? 'project_not_carried' : 'project_membership_has_no_equivalent');
    for (const [index, follower] of list(row, 'followers').entries())
      report.record('projectFollowers', row.gid + ':' + (gid(follower) ?? index + 1), reason ? 'project_not_carried' : 'project_status_subscription_has_no_equivalent');
    if (reason || !team || !name || description === undefined) continue;
    const projectId = id('project', row.gid);
    const ownerGid = gid(row.owner);
    const owner = ownerGid ? people.get(ownerGid) : undefined;
    const createdAt = time(row.created_at) ?? at;
    const updatedAt = time(row.modified_at) ?? createdAt;
    const completed = typeof row.completed === 'boolean' ? row.completed : Boolean(time(row.completed_at));
    if (typeof row.completed !== 'boolean' && !('completed_at' in row))
      report.difference('projects', row.gid, 'completed', 'completion_not_exported_used_active');
    report.missing('projects', row, 'members followers notes owner start_on due_on');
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
  }
  return projects;
}
