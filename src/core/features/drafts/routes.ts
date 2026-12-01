import type { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnvironment } from '../../app/bindings'
import { readRequestJson } from '../../app/input'
import { commentSlot, listDrafts, newIssueSlot, readDraft, writeDraft } from './repository'
import { commentDraftSchema, draftRevisionSchema, issueDraftSchema } from './schema'

const discardSchema = z.strictObject({ revision: draftRevisionSchema })

export function addDraftRoutes(app: Hono<AppEnvironment>) {
  app.get('/drafts', async c => {
    const operator = c.get('operator')
    const scope = { workspaceId: operator.workspaceId, operatorId: operator.id }
    return c.json({ workspaceId: scope.workspaceId, drafts: await listDrafts(c.env.DB, scope) })
  })

  for (const kind of ['new-issue', 'comment'] as const) {
    const path = kind === 'new-issue' ? '/drafts/new-issue' : '/drafts/comments/:identifier'
    const inputSchema = discardSchema.extend({ value: kind === 'new-issue' ? issueDraftSchema : commentDraftSchema })
    app.on(['GET', 'PUT', 'DELETE'], path, async c => {
      const db = c.env.DB
      const operator = c.get('operator')
      const scope = { workspaceId: operator.workspaceId, operatorId: operator.id }
      const slot = kind === 'new-issue' ? newIssueSlot : await commentSlot(db, c.req.param('identifier') ?? '', scope)
      if (!slot) return c.json({ error: 'not_found' }, 404)
      if (c.req.method === 'GET') return c.json(await readDraft(db, scope, slot))
      c.set('mutationPageProjection', true)

      const body = await readRequestJson(c.req.raw)
      const parsed = (c.req.method === 'PUT' ? inputSchema : discardSchema).safeParse(body)
      if (!parsed.success) return c.json({ error: 'invalid_request', message: 'Invalid draft.' }, 400)
      const value = 'value' in parsed.data ? parsed.data.value : null
      const teamId = typeof value === 'object' && value && 'teamId' in value && typeof value.teamId === 'string'
        ? value.teamId || null : null
      if (teamId && !await db.prepare('SELECT 1 FROM teams WHERE workspace_id=? AND id=?')
        .bind(scope.workspaceId, teamId).first()) return c.json({ error: 'not_found', message: 'Team unavailable.' }, 404)
      const saved = await writeDraft(db, scope, slot, parsed.data.revision, value, teamId)
      if (saved) return c.json(saved)
      return c.json(await readDraft(db, scope, slot), 409)
    })
  }
}
