import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnvironment } from '../../app/bindings';
import { readRequestJson } from '../../app/input';
import { SettingsError } from '../settings/repository';
import { listManagedForms, listPublishedForms, saveForm } from './repository';
import { requestFormId, requestFormInputSchema, requestFormVersion } from './schema';

type RequestContext = Context<AppEnvironment>;
const editSchema = requestFormInputSchema.extend({ expectedVersion: requestFormVersion });

function manage(run: (c: RequestContext, teamId: string) => Promise<Response>) {
  return async (c: RequestContext) => {
    try {
      return await run(c, requestFormId.parse(c.req.param('teamId')));
    } catch (error) {
      if (error instanceof z.ZodError)
        return c.json({ error: 'invalid_request', issues: error.issues }, 400);
      if (error instanceof SettingsError)
        return c.json({ error: error.code, message: error.message }, error.status);
      throw error;
    }
  };
}

export function addRequestFormRoutes(app: Hono<AppEnvironment>) {
  app.get('/intake/forms', async c => c.json(await listPublishedForms(c.env.DB, c.get('operatorId'))));
  app.get('/settings/teams/:teamId/request-forms', manage(async (c, teamId) =>
    c.json(await listManagedForms(c.env.DB, c.get('operatorId'), teamId))));
  app.post('/settings/teams/:teamId/request-forms', manage(async (c, teamId) => {
    const input = requestFormInputSchema.parse(await readRequestJson(c.req.raw));
    return c.json(await saveForm(c.env.DB, c.get('operatorId'), teamId, input), 201);
  }));
  app.put('/settings/teams/:teamId/request-forms/:formId', manage(async (c, teamId) => {
    const id = requestFormId.parse(c.req.param('formId'));
    const { expectedVersion, ...input } = editSchema.parse(await readRequestJson(c.req.raw));
    return c.json(await saveForm(c.env.DB, c.get('operatorId'), teamId, input, { id, version: expectedVersion }));
  }));
}
