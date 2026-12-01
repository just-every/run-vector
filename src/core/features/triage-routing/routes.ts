import type { Context, Hono } from 'hono';
import type { AppEnvironment } from '../../app/bindings';
import { readRequestJson } from '../../app/input';
import { SettingsError } from '../settings/repository';
import { routingScope, routingUpdate } from './schema';
import { readRoutingSettings, saveRoutingSettings } from './settings';

export function addTriageRoutingRoutes(app: Hono<AppEnvironment>) {
  const path = '/settings/triage-routing/:scope';
  const respond = (handler: (c: Context<AppEnvironment>, team: string | null) => Promise<Response>) =>
    async (c: Context<AppEnvironment>) => {
      try {
        const scope = routingScope.safeParse(c.req.param('scope'));
        if (!scope.success) throw new SettingsError('invalid_triage_scope', 'Choose a workspace or team scope.', 400);
        return await handler(c, scope.data === 'workspace' ? null : scope.data);
      } catch (error) {
        if (error instanceof SettingsError) return c.json({ error: error.code, message: error.message }, error.status);
        throw error;
      }
    };
  app.get(path, respond(async (c, team) =>
    c.json(await readRoutingSettings(c.env.DB, c.get('operatorId'), team)),
  ));
  app.put(path, respond(async (c, team) => {
    const input = routingUpdate.safeParse(await readRequestJson(c.req.raw));
    if (!input.success) {
      throw new SettingsError('invalid_triage_rules', 'Enter a name, source ID or text, team and priority for each rule.', 400);
    }
    return c.json(await saveRoutingSettings(c.env.DB, c.get('operatorId'), team, input.data));
  }));
}
