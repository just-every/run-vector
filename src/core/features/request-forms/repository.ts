import { createUlid } from '../../shared/ids';
import { administrationContext, audit, commit, guard, SettingsError } from '../administration/transaction';
import { authorityFence, loadAuthority } from '../roles/authority';
import { decide, decisionInputs, type Question } from '../roles/policy';
import {
  requestFormFieldsSchema,
  type RequestForm, type RequestFormInput, type RequestFormSelection, type SubmittedForm,
} from './schema';

type FormRow = {
  id: string;
  team_id: string;
  name: string;
  help_text: string;
  description_template: string;
  fields_json: string;
  published: number;
  version: number;
};

function projection(row: FormRow): RequestForm {
  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    helpText: row.help_text,
    descriptionTemplate: row.description_template,
    fields: requestFormFieldsSchema.parse(JSON.parse(row.fields_json)),
    published: row.published === 1,
    version: row.version,
  };
}

async function teamManagement(db: D1Database, actor: string, teamId: string) {
  const authority = await loadAuthority(db, actor, [teamId]);
  const question: Question = { row: 'teams.settings', teams: [teamId] };
  if (!authority || decide(authority, question) !== 'allow')
    throw new SettingsError('forbidden', 'Your role cannot manage request forms for this team.', 403);
  const team = await db.prepare('SELECT id FROM main.teams WHERE id=? AND workspace_id=? AND archived_at IS NULL')
    .bind(teamId, authority.workspace!).first();
  if (!team) throw new SettingsError('not_found', 'This team is unavailable.', 404);
  return {
    workspace: authority.workspace!,
    fence: authorityFence(actor, authority, decisionInputs(authority, question)),
  };
}

export async function listManagedForms(db: D1Database, actor: string, teamId: string) {
  const { workspace, fence } = await teamManagement(db, actor, teamId);
  const rows = await db.prepare(`SELECT f.* FROM team_request_forms f JOIN main.teams t ON t.id=f.team_id
    WHERE t.id=? AND t.workspace_id=? AND t.archived_at IS NULL AND (${fence.sql})
    ORDER BY f.name COLLATE NOCASE,f.id`).bind(teamId, workspace, ...fence.values).all<FormRow>();
  return rows.results.map(projection);
}

export async function saveForm(
  db: D1Database, actor: string, teamId: string, input: RequestFormInput,
  edit?: { id: string; version: number },
): Promise<RequestForm> {
  const { workspace, fence } = await teamManagement(db, actor, teamId);
  const ctx = await administrationContext(db, actor);
  const id = edit?.id ?? createUlid(new Date(ctx.at));
  const version = (edit?.version ?? 0) + 1;
  const data = [input.name, input.helpText, input.descriptionTemplate, JSON.stringify(input.fields), Number(input.published)];
  const write = edit
    ? ctx.db.prepare(`UPDATE team_request_forms SET name=?,help_text=?,description_template=?,fields_json=?,published=?,
        version=version+1,updated_at=? WHERE id=? AND team_id=? AND version=?`)
      .bind(...data, ctx.at, id, teamId, edit.version)
    : ctx.db.prepare(`INSERT INTO team_request_forms(id,team_id,name,help_text,description_template,fields_json,published,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).bind(id, teamId, ...data, ctx.at, ctx.at);
  const writes = [
    guard(ctx.db, fence.sql, ...fence.values),
    guard(ctx.db, 'EXISTS(SELECT 1 FROM main.teams WHERE id=? AND workspace_id=? AND archived_at IS NULL)', teamId, workspace),
  ];
  if (edit) {
    const current = await db.prepare('SELECT version FROM team_request_forms WHERE id=? AND team_id=?')
      .bind(id, teamId).first<number>('version');
    if (current === null) throw new SettingsError('not_found', 'This request form is unavailable.', 404);
    if (current !== edit.version)
      throw new SettingsError('form_changed', 'This request form changed. Reload it before saving.', 409);
    writes.push(guard(ctx.db, 'EXISTS(SELECT 1 FROM team_request_forms WHERE id=? AND team_id=? AND version=?)',
      id, teamId, edit.version));
  }
  await commit(ctx, [
    ...writes, write,
    ...audit(ctx, edit ? 'request_form.updated' : 'request_form.created', id, input.name,
      edit ? { version: edit.version } : null, { version, published: input.published }),
  ]);
  return { ...input, id, teamId, version };
}

export async function listPublishedForms(db: D1Database, actor: string) {
  const rows = await db.prepare(`SELECT f.* FROM team_request_forms f JOIN teams t ON t.id=f.team_id
    JOIN operators o ON o.workspace_id=t.workspace_id AND o.id=? AND o.removed_at IS NULL AND o.role<>'viewer'
    WHERE t.archived_at IS NULL AND f.published=1 ORDER BY f.name COLLATE NOCASE,f.id`)
    .bind(actor).all<FormRow>();
  return rows.results.map(projection);
}

export const currentPublishedForm =
  'SELECT 1 FROM team_request_forms WHERE team_id=? AND id=? AND version=? AND published=1';

export async function resolveSubmission(db: D1Database, teamId: string, selection: RequestFormSelection) {
  const row = await db.prepare(`SELECT f.* FROM team_request_forms f JOIN teams t ON t.id=f.team_id
    WHERE f.team_id=? AND f.id=? AND f.published=1 AND t.archived_at IS NULL`)
    .bind(teamId, selection.id).first<FormRow>();
  if (!row) throw new SettingsError('not_found', 'This request form is unavailable.', 404);
  const form = projection(row);
  if (form.version !== selection.version)
    throw new SettingsError('form_changed', 'This request form changed. Choose it again before submitting.', 409);

  const submitted = new Map(selection.answers.map(answer => [answer.label, answer.value]));
  const labels = new Set(form.fields.map(field => field.label));
  if (submitted.size !== selection.answers.length || [...submitted.keys()].some(label => !labels.has(label)))
    throw new SettingsError('invalid_request', 'Submit one answer per field on this form.', 400);
  const answers = form.fields.flatMap(({ label, required }) => {
    const value = submitted.get(label);
    if (required && !value)
      throw new SettingsError('invalid_request', `Answer the required field “${label}”.`, 400);
    return value ? [{ label, value }] : [];
  });
  const receipt: SubmittedForm = { id: form.id, version: form.version, name: form.name, answers };
  return { receipt, descriptionTemplate: form.descriptionTemplate };
}
