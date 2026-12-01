import type { Context, Hono } from 'hono';
import { z } from 'zod';
import type { AppEnvironment } from '../../app/bindings';
import { readRequestJson } from '../../app/input';
import { SettingsError } from '../administration/transaction';
import { changeSeriesState, listSeries, saveSeries } from './repository';
import { editSeries, seriesAction, seriesInput } from './schema';

const path = '/settings/teams/:id/recurring-issues';

async function respond(c: Context<AppEnvironment>, action: () => Promise<Response>) {
  try { return await action(); }
  catch (error) {
    if (error instanceof SettingsError) return c.json({error:error.code,message:error.message},error.status);
    if (error instanceof z.ZodError) return c.json({error:'invalid_request',issues:error.issues},400);
    throw error;
  }
}

export function addRecurringIssueRoutes(app: Hono<AppEnvironment>) {
  app.get(path, c => respond(c, async () =>
    c.json(await listSeries(c.env.DB,c.get('operatorId'),c.req.param('id')))));
  app.post(path, c => respond(c, async () => {
    const input = seriesInput.parse(await readRequestJson(c.req.raw));
    return c.json(await saveSeries(c.env.DB,c.get('operatorId'),c.req.param('id'),input),201);
  }));
  app.put(path + '/:seriesId', c => respond(c, async () => {
    const { expectedVersion, ...input } = editSeries.parse(await readRequestJson(c.req.raw));
    return c.json(await saveSeries(c.env.DB,c.get('operatorId'),c.req.param('id')!,input,c.req.param('seriesId')!,expectedVersion));
  }));
  app.patch(path + '/:seriesId', c => respond(c, async () => {
    const { expectedVersion, action } = seriesAction.parse(await readRequestJson(c.req.raw));
    return c.json(await changeSeriesState(c.env.DB,c.get('operatorId'),c.req.param('id')!,c.req.param('seriesId')!,expectedVersion,action));
  }));
}
