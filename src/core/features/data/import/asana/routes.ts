import type { Context, Hono } from 'hono';
import type { AppEnvironment } from '../../../../app/bindings';
import { readRequestJson } from '../../../../app/input';
import { requireOperator } from '../../../auth/service';
import { ImportError } from '../types';
import { asanaApply, asanaInput, asanaRequestBytes } from './source';
import { applyAsana, previewAsana } from './service';

async function owner(c: Context<AppEnvironment>) {
  const operator = await requireOperator(c.env, c.req.raw);
  if (!operator || operator.id !== c.get('operatorId')) throw new ImportError(401, 'unauthenticated');
  const { id, workspaceId: workspace, fence } = operator;
  const role = await c.env.DB.prepare('SELECT role FROM operators WHERE id=? AND workspace_id=? AND removed_at IS NULL')
    .bind(id, workspace).first<string>('role');
  if (role !== 'owner') throw new ImportError(403, 'asana_owner_required', 'The workspace Owner must authorize importing active members.');
  return { id, workspace, fence };
}

export function addAsanaImportRoutes(app: Hono<AppEnvironment>) {
  app.post('/data/import/asana/preview', async c => {
    const actor = await owner(c);
    const request = asanaInput.safeParse(await readRequestJson(c.req.raw, asanaRequestBytes));
    if (!request.success) throw new ImportError(400, 'invalid_asana_input', 'Expected three base64-encoded Asana files.');
    return c.json(await previewAsana(c.env.DB, actor, request.data));
  });
  app.post('/data/import/asana/apply', async c => {
    const actor = await owner(c);
    const request = asanaApply.safeParse(await readRequestJson(c.req.raw, asanaRequestBytes));
    if (!request.success) throw new ImportError(400, 'invalid_asana_input', 'Expected three Asana files and a reviewed fingerprint.');
    const { fingerprint, effectiveAt, acknowledgeOmissions, ...files } = request.data;
    return c.json(await applyAsana(c.env.DB, actor, files, fingerprint, effectiveAt, acknowledgeOmissions));
  });
}
