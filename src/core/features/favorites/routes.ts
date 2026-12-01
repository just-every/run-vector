import type { Hono } from 'hono'
import type { AppEnvironment } from '../../app/bindings'
import { readRequestJson } from '../../app/input'
import { changeFavorites, FavoriteError, readFavorites } from './repository'
import { favoriteCommandSchema } from './schema'

export function addFavoriteRoutes(app: Hono<AppEnvironment>) {
  app.get('/favorites', async c => c.json(await readFavorites(c.env.DB, c.get('operatorId'))))
  app.post('/favorites', async c => {
    const parsed = favoriteCommandSchema.safeParse(await readRequestJson(c.req.raw))
    if (!parsed.success) return c.json({ error: 'invalid_request', issues: parsed.error.issues }, 400)
    try {
      const actor = c.get('operatorId')
      await changeFavorites(c.env.DB, actor, parsed.data)
      c.set('mutationPageProjection', true)
      return c.json(await readFavorites(c.env.DB, actor))
    } catch (error) {
      if (error instanceof FavoriteError)
        return c.json({ error: error.code, message: error.message }, error.status)
      throw error
    }
  })
}
