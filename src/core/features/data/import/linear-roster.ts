import { z } from 'zod';
import { canonicalJson, sha256 } from '../../../../../vendor/base/import-kit/src/d1/index';
import { administrationContext, audit, commit, guard, SettingsError } from '../../administration/transaction';
import { stableImportId } from './ids';
import { ImportError } from './types';

const connection = <T extends z.ZodType>(node: T, limit: number) => z.object({
  nodes: z.array(node).max(limit),
  pageInfo: z.object({ hasNextPage: z.literal(false) }),
});
const instant = z.iso.datetime({ offset: true });
const memberships = connection(z.object({
  id: z.uuid(), owner: z.boolean(), createdAt: instant,
  team: z.object({ key: z.string().min(1).max(32), private: z.boolean().optional(), visibility: z.enum(['public', 'private', 'restricted']).optional() }),
}), 300);
const users = connection(z.object({
  id: z.uuid(), name: z.string().trim().min(1).max(160), email: z.email().max(254).transform(email => email.toLowerCase()),
  active: z.boolean(), admin: z.boolean(), owner: z.boolean(), guest: z.boolean(), app: z.boolean(),
  disableReason: z.string().nullable(), createdAt: instant, archivedAt: instant.nullable(),
  teamMemberships: memberships,
}), 300);
export const linearRosterInput = z.object({
  export: z.object({ data: z.object({ users }), errors: z.array(z.never()).optional() }),
  teamPrefixes: z.record(z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/), z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/)).optional(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});

type Roster = z.output<typeof linearRosterInput>['export'];
type ReceiptRow = { sourceId: string; carried: boolean; reason?: string };
type Operator = { id: string; email: string; name: string; role: string; removed_at: string | null; suspended_at: string | null; identity: string | null };
type Team = { id: string; identifier_prefix: string; is_private: number; archived_at: string | null };
type TeamMember = { team_id: string; operator_id: string; role: string };

async function planRoster(db: D1Database, actor: string, file: Roster, teamPrefixes: Record<string, string>) {
  const ctx = await administrationContext(db, actor);
  const owner = "EXISTS(SELECT 1 FROM main.operators WHERE id=? AND workspace_id=? AND role='owner' AND removed_at IS NULL)";
  if (!await ctx.db.prepare('SELECT 1 WHERE ' + owner).bind(actor, ctx.workspace).first()) throw new ImportError(403, 'forbidden');
  if (new Set(Object.values(teamPrefixes)).size !== Object.keys(teamPrefixes).length)
    throw new ImportError(400, 'duplicate_linear_team_mapping');
  const targetPrefix = (key: string) => Object.hasOwn(teamPrefixes, key) ? teamPrefixes[key] : key;
  const people = file.data.users.nodes;
  const ids = new Set<string>(), emails = new Set<string>(), membershipIds = new Set<string>();
  const sourceByTarget = new Map<string, string>();
  for (const person of people) {
    if (ids.has(person.id) || emails.has(person.email) || new Set(person.teamMemberships.nodes.map(row => targetPrefix(row.team.key))).size !== person.teamMemberships.nodes.length)
      throw new ImportError(400, 'duplicate_linear_roster_identity', 'A Linear user ID, email, or team membership occurs more than once.');
    ids.add(person.id);
    emails.add(person.email);
    for (const membership of person.teamMemberships.nodes) {
      const source = membership.team.key, target = targetPrefix(source);
      if (sourceByTarget.has(target) && sourceByTarget.get(target) !== source)
        throw new ImportError(400, 'duplicate_linear_team_mapping');
      sourceByTarget.set(target, source);
      if (membershipIds.has(membership.id)) throw new ImportError(400, 'duplicate_linear_roster_identity', 'A Linear membership ID occurs more than once.');
      membershipIds.add(membership.id);
    }
  }
  if (people.length + membershipIds.size > 400) throw new ImportError(413, 'linear_roster_membership_limit');

  const productId = (id: string) => stableImportId(ctx.workspace, 'linear-roster', id, 'operator');
  const [operators, teams, members, authAccounts] = await ctx.db.batch([
    ctx.db.prepare(`SELECT o.id,o.email,o.name,o.role,o.removed_at,o.suspended_at,a.status AS identity
      FROM main.operators o LEFT JOIN vector_auth_operators m ON m.operator_id=o.id LEFT JOIN oa_operators a ON a.id=m.auth_id
      WHERE o.workspace_id=? AND (o.id IN (SELECT value FROM json_each(?)) OR lower(o.email) IN (SELECT value FROM json_each(?)))`)
      .bind(ctx.workspace, JSON.stringify(people.map(person => productId(person.id))), JSON.stringify([...emails])),
    ctx.db.prepare('SELECT id,identifier_prefix,is_private,archived_at FROM main.teams WHERE workspace_id=?').bind(ctx.workspace),
    ctx.db.prepare(`SELECT m.team_id,m.operator_id,m.role FROM main.team_members m JOIN main.operators o ON o.id=m.operator_id
      WHERE o.workspace_id=? AND lower(o.email) IN (SELECT value FROM json_each(?))`).bind(ctx.workspace, JSON.stringify([...emails])),
    ctx.db.prepare('SELECT email FROM oa_operators WHERE email IN (SELECT value FROM json_each(?))').bind(JSON.stringify([...emails])),
  ]);
  const authEmails = new Set((authAccounts.results as { email: string }[]).map(row => row.email));
  const existing = operators.results as Operator[];
  const byId = new Map(existing.map(row => [row.id, row]));
  const byEmail = new Map(existing.map(row => [row.email.toLowerCase(), row]));
  const byPrefix = new Map((teams.results as Team[]).map(row => [row.identifier_prefix, row]));
  const teamRoles = new Map((members.results as TeamMember[]).map(row => [row.team_id + ':' + row.operator_id, row.role]));

  const roster: ReceiptRow[] = [], teamMemberships: ReceiptRow[] = [];
  const reviewedIdentities: string[] = [];
  let created = 0;
  const inserts: D1PreparedStatement[] = [], grants: D1PreparedStatement[] = [];
  for (const person of people) {
    const role = person.owner ? 'owner' : person.admin ? 'admin' : person.guest ? 'guest' : 'member';
    const id = productId(person.id);
    const current = byId.get(id) ?? byEmail.get(person.email);
    const mapped = person.teamMemberships.nodes.map(row => ({ row, team: byPrefix.get(targetPrefix(row.team.key)), role: row.owner ? 'owner' : 'member' }));
    const sameTeam = (team: Team | undefined, source: typeof mapped[number]['row']['team']): team is Team => {
      // Legacy private=true unambiguously denotes a private team. A false flag
      // alone cannot distinguish public from a child of a private Linear team.
      const visibility = source.visibility ?? (source.private ? 'private' : undefined);
      return Boolean(team && !team.archived_at && visibility === (team.is_private ? 'private' : 'public'));
    };
    const reject = (reason: string) => {
      roster.push({ sourceId: person.id, carried: false, reason });
      for (const { row } of mapped) teamMemberships.push({ sourceId: row.id, carried: false, reason });
    };
    if (person.app) { reject('Application accounts require a new Vector integration.'); continue; }
    if (!person.active && /invit/i.test(person.disableReason ?? '')) { reject('Pending Linear invitations confer no Vector access.'); continue; }
    if (person.guest && (person.owner || person.admin || !mapped.length || mapped.some(({ row, team }) => row.owner || !sameTeam(team, row.team)))) {
      reject('Guest access requires every original team to exist with matching privacy and member-only grants.');
      continue;
    }

    const privateTeams = mapped.filter(({ team, row }) => sameTeam(team, row.team) && team.is_private).map(({ team }) => team!.id);
    if (person.owner && [...byPrefix.values()].some(team => team.is_private && !privateTeams.includes(team.id))) {
      reject('A Vector Owner can read private teams outside the source memberships.');
      continue;
    }

    if (current) {
      const sourceTeams = new Set(mapped.filter(({ row, team }) => sameTeam(team, row.team)).map(({ team }) => team!.id));
      if ((members.results as TeamMember[]).some(member => member.operator_id === current.id && !sourceTeams.has(member.team_id))) {
        reject('The existing Vector identity has team grants outside the source roster. Its access was left unchanged.');
        continue;
      }
      const matchingState = person.active
        ? current.removed_at === null && current.identity === 'active'
        : current.suspended_at !== null && current.identity === 'inactive';
      if (!matchingState || current.email.toLowerCase() !== person.email || current.role !== role || current.name !== person.name) {
        reject('An existing or previously erased Vector identity conflicts. Its name, role and access were left unchanged.');
        continue;
      }
    } else {
      if (authEmails.has(person.email)) { reject('An existing Vector auth account or invitation already uses this address.'); continue; }
      created++;
      if (person.owner) inserts.push(guard(ctx.db, `NOT EXISTS(SELECT 1 FROM main.teams WHERE workspace_id=? AND is_private=1
        AND id NOT IN (SELECT value FROM json_each(?)))`, ctx.workspace, JSON.stringify(privateTeams)));
      const suspendedAt = person.active ? null : person.archivedAt ?? ctx.at;
      inserts.push(ctx.db.prepare(`INSERT INTO operators(id,workspace_id,name,email,role,created_at,updated_at,removed_at,suspended_at,suspended_by)
        SELECT ?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM oa_operators WHERE email=?)`)
        .bind(id, ctx.workspace, person.name, person.email, role, person.createdAt, ctx.at, suspendedAt, suspendedAt, suspendedAt ? actor : null, person.email));
      inserts.push(guard(ctx.db, `changes()=1 AND EXISTS(SELECT 1 FROM main.operators o JOIN vector_auth_operators m ON m.operator_id=o.id JOIN oa_operators a ON a.id=m.auth_id
        WHERE o.id=? AND o.workspace_id=? AND o.email=? AND o.name=? AND o.role=? AND (o.removed_at IS NULL)=? AND a.status=?)`,
        id, ctx.workspace, person.email, person.name, role, Number(person.active), person.active ? 'active' : 'inactive'));
    }

    reviewedIdentities.push(current?.id ?? id);
    roster.push({ sourceId: person.id, carried: true });
    for (const { row, team, role: teamRole } of mapped) {
      if (!sameTeam(team, row.team)) {
        teamMemberships.push({ sourceId: row.id, carried: false, reason: 'The destination team must be active and match the source visibility. Export team.visibility to distinguish public and restricted teams.' });
        continue;
      }
      if (current && teamRoles.get(team.id + ':' + current.id) !== teamRole) {
        teamMemberships.push({ sourceId: row.id, carried: false, reason: 'The existing Vector member has different team access. Its grants were left unchanged.' });
        continue;
      }
      if (!current) {
        grants.push(guard(ctx.db, 'EXISTS(SELECT 1 FROM main.teams WHERE id=? AND workspace_id=? AND identifier_prefix=? AND is_private=? AND archived_at IS NULL)',
          team.id, ctx.workspace, targetPrefix(row.team.key), team.is_private));
        grants.push(ctx.db.prepare("INSERT INTO team_members(team_id,operator_id,role,created_at,updated_at) VALUES(?,?,?,?,?)")
          .bind(team.id, id, teamRole, row.createdAt, ctx.at));
      }
      reviewedIdentities.push(team.id);
      teamMemberships.push({ sourceId: row.id, carried: true });
    }
  }
  const counts = (rows: ReceiptRow[]) => {
    const carried = rows.filter(row => row.carried).length;
    return { in: rows.length, carried, reportedNotCarried: rows.length - carried };
  };
  const report = { people: counts(roster), teamMemberships: counts(teamMemberships), rows: roster, memberships: teamMemberships };
  const reviewed = sha256(canonicalJson({ workspace: ctx.workspace, file, teamPrefixes, report, reviewedIdentities }));
  if (!await ctx.db.prepare('SELECT 1 WHERE ' + owner).bind(actor, ctx.workspace).first()) throw new ImportError(403, 'forbidden');
  return { ctx, report, reviewed, created, writes: [
    guard(ctx.db, owner, actor, ctx.workspace), ...inserts, ...grants,
    ...audit(ctx, 'operator.linear_roster_imported', ctx.workspace, 'Linear roster', null, { created, teamMemberships: grants.length / 2 }),
  ] };
}

export async function moveLinearRoster(db: D1Database, actor: string, file: Roster, teamPrefixes: Record<string, string> = {}, fingerprint?: string) {
  const plan = await planRoster(db, actor, file, teamPrefixes);
  const receipt = { ...plan.report, fingerprint: plan.reviewed };
  if (fingerprint === undefined) return receipt;
  if (fingerprint !== plan.reviewed) throw new ImportError(409, 'import_review_changed');
  if (plan.created) {
    try {
      await commit(plan.ctx, plan.writes);
    } catch (error) {
      if (!(error instanceof SettingsError) || error.code !== 'administration_conflict') throw error;
      const current = await planRoster(db, actor, file, teamPrefixes);
      if (current.created || current.reviewed !== fingerprint) throw error;
      return { ...receipt, created: 0 };
    }
  }
  return { ...receipt, created: plan.created };
}
