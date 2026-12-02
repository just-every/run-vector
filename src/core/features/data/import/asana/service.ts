import { Buffer } from 'node:buffer';
import { canonicalJson, sha256 } from '../../../../../../vendor/base/import-kit/src/d1/index';
import { guard } from '../../../administration/transaction';
import { AuthorityChangedError, isMutationAccessError, RestoreReservationError } from '../../../auth/mutation-database';
import type { ImportActor } from '../authority';
import { ImportError } from '../types';
import { wireDatabase } from '../wire';
import { add, importState, planPeople, planProjects, planTeams, readDestination, type Writes } from './catalogue';
import { reconciliation, type Receipt } from './receipt';
import { readAsanaFiles, type AsanaInput } from './source';
import { planTasks } from './tasks';

type Result = Receipt & { id: string; sourceWorkspace: string; appliedAt: string };
type Stored = { file_digest: string; receipt_json: string };

async function retained(db: D1Database, actor: ImportActor, sourceWorkspace: string) {
  // A replay has no later write. Bind the receipt read to the request's
  // live session and Owner authority in the same snapshot as the result.
  const [receipt] = await db.batch<Stored>([
    db.prepare('SELECT file_digest, receipt_json FROM vector_asana_imports WHERE workspace_id=? AND source_workspace=?')
      .bind(actor.workspace, sourceWorkspace),
  ]);
  return receipt.results[0];
}
function readReceipt(row: Stored, digest: string): Result {
  if (row.file_digest !== digest)
    throw new ImportError(409, 'asana_source_changed', 'This Asana workspace already has an import. Changed files cannot overwrite it.');
  return JSON.parse(row.receipt_json) as Result;
}
const planVersion = 'asana-resource-v2';

async function plan(db: D1Database, actor: ImportActor, input: AsanaInput, effectiveAt: string) {
  const source = await readAsanaFiles(input);
  const existing = await retained(db, actor, source.workspace);
  if (existing) {
    const result = readReceipt(existing, source.digest);
    return { replayed: true as const, result, fingerprint: sha256(planVersion + source.digest), effectiveAt: result.appliedAt };
  }
  const destination = await readDestination(db, actor.workspace, [...source.joined.values()]);
  const report = reconciliation();
  const state = importState(actor, source.workspace, effectiveAt, destination, report);
  const people = planPeople(state, source.memberRows, source.joined);
  const teams = planTeams(state, source.rows.filter(row => row.resource_type === 'team'), people);
  const projects = planProjects(state, source.projectRows, people, teams, source.editable);
  planTasks(state, source.rows.filter(row => row.resource_type === 'task'), projects, people);
  for (const row of source.rows)
    if (row.resource_type !== 'task' && row.resource_type !== 'team') {
      const entity = row.resource_type + 'Resources';
      report.record(entity, row.gid, 'resource_has_no_supported_mapping');
      report.unknown(entity, row.gid, row, '', 'resource_not_carried');
    }

  const receipt = report.receipt;
  const id = state.id('run', state.source);
  const result: Result = { id, sourceWorkspace: source.workspace, appliedAt: effectiveAt, ...receipt };
  const json = JSON.stringify(result);
  if (!Object.values(receipt.counts).some(count => count.carried))
    throw new ImportError(400, 'asana_empty_import', 'No source records can be carried. Review the omissions.', { receipt });
  if (Buffer.byteLength(json) > 512 * 1024)
    throw new ImportError(413, 'asana_report_limit', 'The reconciliation receipt exceeds 512 KiB.');
  const fingerprint = sha256(canonicalJson([planVersion, actor.id, source.digest, result, [...state.writes]]));
  add(state.writes, 'vector_asana_imports', 'workspace_id,source_workspace,id,file_digest,receipt_json,created_at',
    actor.workspace, source.workspace, id, source.digest, json, effectiveAt);
  add(state.writes, 'audit_records', 'id,actor_operator_id,action,subject_identifier,subject_id,created_at,updated_at',
    state.id('audit', state.source), actor.id, 'asana.imported', state.source, id, effectiveAt, effectiveAt);
  return { replayed: false as const, result, effectiveAt, fingerprint, digest: source.digest, writes: state.writes };
}

export async function previewAsana(db: D1Database, actor: ImportActor, input: AsanaInput) {
  const { result, fingerprint, effectiveAt, replayed } = await plan(db, actor, input, new Date().toISOString());
  return { result, fingerprint, effectiveAt, replayed };
}

// Foreign-key order is explicit. Each statement inserts a set of rows through
// one binding, with limited chunk sizes. One D1 batch commits the entire move.
const tables = [
  'operators', 'notification_preferences', 'teams', 'team_members', 'workflow_statuses',
  'projects', 'team_issue_sequences', 'issues', 'issue_activity', 'issue_alias_prefixes',
  'issue_aliases', 'issue_followers', 'issue_comments', 'due_reminder_suppressions',
  'issue_parents', 'issue_dependencies', 'vector_asana_imports', 'audit_records',
];
function inserts(db: D1Database, writes: Writes) {
  const statements: D1PreparedStatement[] = [];
  const written: string[] = [];
  for (const table of tables) {
    const group = writes.get(table);
    if (!group) continue;
    written.push(table);
    const fields = group.columns.split(',');
    const values = fields.map((_field, index) => `json_extract(value,'$[${index}]')`).join(',');
    // Keep any Owner's existing alias activation choice.
    const conflict = table === 'issue_alias_prefixes' ? ' WHERE 1 ON CONFLICT(workspace_id,prefix) DO NOTHING' : '';
    const sql = `INSERT INTO ${table}(${group.columns}) SELECT ${values} FROM json_each(?)${conflict}`;
    let chunk: string[] = [];
    let size = 2;
    for (const row of group.rows) {
      const json = JSON.stringify(row);
      if (chunk.length && size + json.length * 6 > 512 * 1024) {
        statements.push(db.prepare(sql).bind('[' + chunk.join(',') + ']'));
        chunk = [];
        size = 2;
      }
      chunk.push(json);
      size += json.length * 6 + 1;
    }
    if (chunk.length) statements.push(db.prepare(sql).bind('[' + chunk.join(',') + ']'));
    if (table === 'operators') {
      // A restored installation checks this grant on every sign-in, even after
      // releasing held effects. Grant only the new identities in this batch.
      statements.push(db.prepare(`INSERT INTO vector_restore_operator_grants(auth_id,approved_at)
        SELECT m.auth_id,o.created_at FROM json_each(?) n JOIN operators o ON o.id=n.value
        JOIN vector_auth_operators m ON m.operator_id=o.id WHERE EXISTS(SELECT 1 FROM vector_restore_status)`)
        .bind(JSON.stringify(group.rows.map(row => row[0]))));
    }
  }
  if (written.length !== writes.size) throw Error('Asana import has an unclassified write set');
  if (statements.length > 400)
    throw new ImportError(413, 'asana_write_limit', 'The reviewed file exceeds the atomic write budget.');
  return statements;
}

export async function applyAsana(db: D1Database, actor: ImportActor, input: AsanaInput, fingerprint: string, effectiveAt: string, acknowledged: boolean) {
  const reviewed = await plan(db, actor, input, effectiveAt);
  if (reviewed.replayed) return { result: reviewed.result, replayed: true };
  if (reviewed.fingerprint !== fingerprint)
    throw new ImportError(409, 'asana_review_changed', 'The files or destination changed. Preview again.');
  if (!acknowledged && (reviewed.result.omitted.length || reviewed.result.fieldDifferences.length || reviewed.result.destinationDefaults.length))
    throw new ImportError(400, 'asana_omissions_unreviewed', 'Acknowledge the omissions, field differences and destination defaults before applying.');
  const wire = wireDatabase(db);
  const emails = (reviewed.writes.get('operators')?.rows ?? []).map(row => row[3]);
  const prefixes = (reviewed.writes.get('teams')?.rows ?? []).map(row => row[3]);
  try {
    await wire.batch([
      guard(wire, "EXISTS(SELECT 1 FROM operators WHERE id=? AND workspace_id=? AND role='owner' AND removed_at IS NULL)", actor.id, actor.workspace),
      guard(wire, `NOT EXISTS(SELECT 1 FROM json_each(?) e WHERE EXISTS(SELECT 1 FROM oa_operators WHERE email=e.value COLLATE NOCASE)
        OR EXISTS(SELECT 1 FROM operators WHERE email=e.value COLLATE NOCASE))`, JSON.stringify(emails)),
      guard(wire, `NOT EXISTS(SELECT 1 FROM issue_prefix_sequences WHERE workspace_id=? AND identifier_prefix IN (SELECT value FROM json_each(?)))`,
        actor.workspace, JSON.stringify(prefixes)),
      ...inserts(wire, reviewed.writes),
    ]);
  } catch (error) {
    if (isMutationAccessError(error) || error instanceof AuthorityChangedError || error instanceof RestoreReservationError || error instanceof ImportError) throw error;
    const existing = await retained(db, actor, reviewed.result.sourceWorkspace);
    if (existing) return { result: readReceipt(existing, reviewed.digest), replayed: true };
    if (/UNIQUE constraint|malformed JSON/.test(String(error)))
      throw new ImportError(409, 'asana_destination_changed', 'Destination records changed during apply. Preview again.');
    throw new ImportError(503, 'asana_import_failed', 'The transaction failed. No partial import was published.');
  }
  return { result: reviewed.result, replayed: false };
}
