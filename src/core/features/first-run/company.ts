import { z } from 'zod';
import type { FirstRunContent } from '@runeditrun/rer/modules/first-run';
import type { WorkerBindings } from '../../app/bindings';
import { createUlid } from '../../shared/ids';
import { auditStatement } from '../audit/producer';
import readCompanyContent from './company-content.mjs';

export const { content: companyContent, starter } = readCompanyContent();

const offer = z.object({
  name: z.string().trim().min(1).max(160),
});
const projects = z.array(offer).max(50);
const company = z.object({
  about: z.string().trim().max(500).optional(),
  offers: projects.default([]),
  email: z.string().max(254).regex(/^[a-z0-9.!+_%\-]+@[a-z0-9\-]+(?:\.[a-z0-9\-]+)+$/i).optional(),
  website: z.url({ protocol: /^https?$/ }).optional(),
});

export async function applyCompanyContent(env: WorkerBindings, content: FirstRunContent) {
  if (env.SEED_SAMPLE_DATA === 'true') return;
  const { about, offers, email, website } = company.parse(content);
  const input = JSON.stringify({ about, offers });
  await env.DB.batch([
    env.DB.prepare(`UPDATE vector_company_setup SET input=?,support_email=?,support_website=?
      WHERE singleton=1 AND workspace_id IS NULL AND json_extract(input,'$.starter')=1
      AND NOT EXISTS(SELECT 1 FROM workspace_settings)`)
      .bind(input, email ?? null, website ?? null),
    env.DB.prepare(`INSERT INTO vector_company_setup(singleton,input,support_email,support_website)
      SELECT 1,?,?,? WHERE NOT EXISTS(SELECT 1 FROM workspace_settings)
      ON CONFLICT(singleton) DO NOTHING`)
      .bind(input, email ?? null, website ?? null),
  ]);
}

export async function pendingCompanyProjects(db: D1Database) {
  // Older migration rehearsals provision an owner before 0144 adds this table.
  if (!await db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='vector_company_setup'").first())
    return null;
  const input = await db.prepare('SELECT input FROM vector_company_setup WHERE singleton=1 AND workspace_id IS NULL')
    .first<string>('input');
  return input === null ? null : company.pick({ about: true, offers: true }).extend({ starter: z.literal(true).optional() }).parse(JSON.parse(input));
}

export function companyBootstrapWrites(
  db: D1Database, input: NonNullable<Awaited<ReturnType<typeof pendingCompanyProjects>>>,
  workspaceId: string, ownerId: string, at: string, ownClaim: string,
) {
  const suppliedTitles = new Set(input.offers.map(({ name }) => name).filter(name => name.length <= 120));
  const assignedTitles = new Set<string>();
  const records = input.offers.map(({ name }) => {
    let title = name;
    // Preserve one project per offer and reserve names that already fit the native limit.
    if (name.length > 120 || assignedTitles.has(name)) {
      const prefix = name.slice(0, 112).replace(/[\uD800-\uDBFF]$/, '');
      const ellipsis = prefix === name ? '' : '…';
      let number = 2;
      do { title = `${prefix}${ellipsis} (${number++})`; } while (suppliedTitles.has(title) || assignedTitles.has(title));
    }
    assignedTitles.add(title);
    const description = [name === title ? undefined : name, input.about].filter(Boolean).join('\n\n');
    return { id: createUlid(new Date(at)), name: title, description };
  });
  const audit = auditStatement({
    workspace: workspaceId, actor: 'installer', kind: 'automation',
    action: 'workspace.company_setup', subject: workspaceId, at,
    condition: { sql: ownClaim, params: [workspaceId] },
  });
  return [
    db.prepare(`INSERT INTO projects(id,workspace_id,name,description,lead_operator_id,lifecycle,created_at,updated_at)
      SELECT json_extract(value,'$.id'),?,json_extract(value,'$.name'),json_extract(value,'$.description'),?,'planned',?,?
      FROM json_each(?) WHERE ${ownClaim}`)
      .bind(workspaceId, ownerId, at, at, JSON.stringify(records), workspaceId),
    db.prepare(`UPDATE vector_company_setup SET workspace_id=?,input=?
      WHERE singleton=1 AND workspace_id IS NULL AND ${ownClaim}`).bind(workspaceId, input.starter ? '{"starter":true}' : null, workspaceId),
    ...(input.starter ? [] : [
      db.prepare('UPDATE workspace_installation SET setup_completed_at=? WHERE workspace_id=?').bind(at, workspaceId),
    ]),
    db.prepare(audit.sql).bind(...audit.params),
  ];
}

export function installedCompany(db: D1Database, workspaceId: string | null = null) {
  return db.prepare(`SELECT w.name,c.support_email AS email,c.support_website AS website
    FROM vector_company_setup c JOIN workspace_settings w ON w.id=c.workspace_id
    WHERE c.singleton=1 AND c.input IS NULL AND (? IS NULL OR w.id=?)`).bind(workspaceId, workspaceId)
    .first<{ name: string; email: string | null; website: string | null }>();
}

export async function hasStarterProject(db: D1Database, operatorId: string) {
  return Boolean(await db.prepare(`SELECT 1 FROM vector_company_setup c
    JOIN workspace_installation i ON i.workspace_id=c.workspace_id
    WHERE c.singleton=1 AND i.setup_operator_id=? AND json_extract(c.input,'$.starter')=1`)
    .bind(operatorId).first());
}
