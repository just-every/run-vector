import { expect, it } from 'vitest'
import { contractWith } from '../contract-tags'
import { collaborationFixture } from './collaboration-fixture'
import { request } from './base-auth-fixture'
import { emptyNewIssueDraft } from '../../src/core/features/issues/ui/new-issue-draft'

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
    expect(await f.data(f.bobCookie, path)).toEqual({ revision: saved.revision, value: values[index] })
    expect(await f.data(f.caraCookie, path)).toEqual({ revision: null, value: null })
    expect((await f.any(f.caraCookie, path, 'DELETE', { revision: saved.revision })).status).toBe(409)
    expect((await request('/api' + path)).status).toBe(401)
  }
  expect((await f.data(f.bobCookie, '/drafts')).drafts).toHaveLength(2)
  expect(await f.data(f.caraCookie, '/drafts')).toEqual({ drafts: [] })
  expect(await f.data(f.cookie, '/drafts')).toEqual({ drafts: [] })
  for (const [index, path] of paths.entries()) {
    const remove = await f.any(f.bobCookie, path, 'DELETE', { revision: revisions[index] })
    expect(remove.status, await remove.clone().text()).toBe(200)
    const replay = await f.any(f.bobCookie, path, 'PUT', { revision: revisions[index], value: values[index] })
    expect(replay.status).toBe(409)
    expect(await replay.json()).toEqual({ ...await remove.json() as object, value: null })
  }
  expect(await f.data(f.bobCookie, '/drafts')).toEqual({ drafts: [] })
})
