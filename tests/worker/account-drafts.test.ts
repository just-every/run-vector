import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { contractWith } from '../contract-tags'
import { collaborationFixture } from './collaboration-fixture'
import { bindings, origin, request, signIn } from './base-auth-fixture'
import { httpExport } from './http-archive-fixture'
import { emptyNewIssueDraft } from '../../src/core/features/issues/ui/new-issue-draft'
import { emptyDraft } from '../../src/core/features/drafts/schema'
import { createApiApp } from '../../src/core/app/api'

contractWith(it, 'ISSUE-028', 'account drafts use private native routes and reject stale writes after discard', async () => {
  const f = await collaborationFixture()
  const teamId = f.initial.teams[0].id
  const issue = await f.create()
  const paths = ['/drafts/new-issue', `/drafts/comments/${issue.identifier}`]
  const title = 'Unpublished account issue'
  const comment = 'Unpublished account comment'
  const values = [{ ...emptyNewIssueDraft, teamId, title }, comment]
  const revisions = []
  for (const [index, path] of paths.entries()) {
    const save = await f.any(f.bobCookie, path, 'PUT', { revision: null, value: values[index] })
    expect(save.status, await save.clone().text()).toBe(200)
    const saved = await save.json() as { revision: string }
    revisions.push(saved.revision)
    expect(await f.data(f.bobCookie, path)).toEqual({ revision: saved.revision, clearedRevision: null, value: values[index] })
    expect(await f.data(f.caraCookie, path)).toEqual(emptyDraft)
    const originalAccount = path + '?draftOwner=' + f.bob
    expect((await f.any(f.caraCookie, originalAccount)).status).toBe(401)
    expect((await f.any(f.caraCookie, originalAccount, 'PUT', { revision: null, value: values[index] })).status).toBe(401)
    expect((await f.any(f.caraCookie, path, 'DELETE', { revision: saved.revision })).status).toBe(409)
    expect((await request('/api' + path)).status).toBe(401)
  }
  expect((await f.data(f.bobCookie, '/drafts')).drafts).toHaveLength(2)
  expect((await f.data(f.caraCookie, '/drafts')).drafts).toEqual([])
  expect((await f.data(f.cookie, '/drafts')).drafts).toEqual([])
  for (const [index, path] of paths.entries()) {
    const remove = await f.any(f.bobCookie, path, 'DELETE', { revision: revisions[index] })
    expect(remove.status, await remove.clone().text()).toBe(200)
    const replay = await f.any(f.bobCookie, path, 'PUT', { revision: revisions[index], value: values[index] })
    expect(replay.status).toBe(409)
    const cleared = await remove.json() as { revision: string }
    expect(await replay.json()).toEqual({ revision: cleared.revision, clearedRevision: cleared.revision, value: null })
  }
  expect((await f.data(f.bobCookie, '/drafts')).drafts).toEqual([])
})

contractWith(it, 'ISSUE-028', 'suspension hides drafts, workspace export omits them, and erasure removes them', async () => {
  const f = await collaborationFixture()
  const email = (await env.DB.prepare('SELECT email FROM operators WHERE id=?').bind(f.bob).first<string>('email'))!
  const issue = await f.create()
  const path = `/drafts/comments/${issue.identifier}`
  const value = 'Private draft survives suspension'
  expect((await f.any(f.bobCookie, path, 'PUT', { revision: null, value })).status).toBe(200)

  const archive = await httpExport(f.call)
  const manifest = archive[0]
  expect(manifest.kind).toBe('manifest')
  if (manifest.kind === 'manifest') expect(manifest.tables.some(table => table.name === 'account_drafts')).toBe(false)
  expect(JSON.stringify(archive)).not.toContain(value)
  const suspend = () => f.call(`/settings/operators/${f.bob}/suspend`, 'POST', { assignments: 'keep' })
  expect((await suspend()).status).toBe(200)
  expect((await f.any(f.bobCookie, path)).status).toBe(401)
  expect((await f.data(f.cookie, '/drafts')).drafts).toEqual([])
  expect((await f.call(`/settings/operators/${f.bob}/reactivate`, 'POST', {})).status).toBe(200)
  const session = await signIn(email)
  expect((await f.data(session, path)).value).toBe(value)

  expect((await suspend()).status).toBe(200)
  const subject = { email }
  const preview = await f.call('/data/erasure/preview', 'POST', subject)
  expect(preview.status).toBe(200)
  const { confirmation } = await preview.json() as { confirmation: string }
  const erased = await f.call('/data/erasure', 'POST', { subject, confirmation })
  expect(erased.status, await erased.clone().text()).toBe(200)
  expect(await env.DB.prepare('SELECT 1 FROM account_drafts WHERE operator_id=?').bind(f.bob).first()).toBeNull()
})

contractWith(it, 'ISSUE-028', 'drafts follow current private-team access as well as account ownership', async () => {
  const f = await collaborationFixture()
  const team = { name: 'Draft visibility team', identifierPrefix: 'DRAFT', isPrivate: true }
  const settings = await f.mutate('/settings/teams', 'POST', team)
  const teamId = settings.teams.find(row => row.name === team.name)!.id
  const issue = await f.create({ teamId })
  const memberPath = `/settings/teams/${teamId}/members/${f.bob}`
  const commentPath = `/drafts/comments/${issue.identifier}`
  const commentValue = 'Private team comment draft'
  const issueValue = { ...emptyNewIssueDraft, teamId, title: 'Private team issue draft' }

  expect((await f.any(f.bobCookie, commentPath)).status).toBe(404)
  await f.mutate(memberPath, 'PUT', { role: 'member' })
  for (const [path, value] of [[commentPath, commentValue], ['/drafts/new-issue', issueValue]] as const) {
    expect((await f.any(f.bobCookie, path, 'PUT', { revision: null, value })).status).toBe(200)
  }
  expect(await f.data(f.cookie, commentPath)).toEqual(emptyDraft)
  expect((await f.data(f.bobCookie, '/drafts')).drafts).toHaveLength(2)

  await f.mutate(memberPath, 'DELETE')
  expect((await f.any(f.bobCookie, commentPath)).status).toBe(404)
  expect((await f.data(f.bobCookie, '/drafts/new-issue')).value).toBeNull()
  expect((await f.data(f.bobCookie, '/drafts')).drafts).toEqual([])

  await f.mutate(memberPath, 'PUT', { role: 'member' })
  expect((await f.data(f.bobCookie, commentPath)).value).toBe(commentValue)
  expect((await f.data(f.bobCookie, '/drafts/new-issue')).value).toEqual(issueValue)

  // Exercise the native router against a second workspace in the same test DB.
  const workspace = '01J00000000000000000000774'
  const original = await env.DB.prepare('SELECT workspace_id FROM operators WHERE id=?')
    .bind(f.bob).first<string>('workspace_id')
  const move = (destination: string | null) => env.DB.prepare('UPDATE operators SET workspace_id=? WHERE id=?').bind(destination, f.bob)
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace_settings(id,name,timezone,created_at,updated_at) VALUES(?,'Other','UTC','now','now')").bind(workspace),
    move(workspace),
  ])
  try {
    const api = createApiApp()
    const call = (path: string, value?: unknown) => api.request(origin + path, {
      method: value === undefined ? 'GET' : 'PUT',
      headers: { host: new URL(origin).host, origin, cookie: f.bobCookie, 'content-type': 'application/json' },
      body: value === undefined ? undefined : JSON.stringify({ revision: null, value }),
    }, bindings)
    expect(await (await call('/drafts')).json()).toEqual({ workspaceId: workspace, drafts: [] })
    expect(await (await call('/drafts/new-issue')).json()).toEqual(emptyDraft)
    expect((await call('/drafts/new-issue', issueValue)).status).toBe(404)
    expect((await call(commentPath)).status).toBe(404)
    expect((await call(commentPath, commentValue)).status).toBe(404)
  } finally {
    await env.DB.batch([move(original), env.DB.prepare('DELETE FROM workspace_settings WHERE id=?').bind(workspace)])
  }
})
