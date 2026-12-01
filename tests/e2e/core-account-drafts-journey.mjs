import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { readDevelopmentLink } from './outbox-session.mjs'

export async function accountDraftsJourney({ browser, owner, base, state, teamId, record }) {
  const call = async (context, path, { method = 'GET', data, status = 200, headers = {} } = {}) => {
    const response = await context.request.fetch(base + path, { method, data, headers: { Origin: base, ...headers } })
    assert.equal(response.status(), status, `${method} ${path}`)
    return response.json()
  }
  const contexts = await Promise.all(Array.from({ length: 3 }, () =>
    browser.newContext({ viewport: { width: 1440, height: 1000 }, extraHTTPHeaders: { Connection: 'close' } }),
  ))
  const [first, second, other] = contexts
  const errors = []
  async function signIn(context, email, invite) {
    if (invite) {
      await call(owner, '/api/settings/operators/invite', {
        method: 'POST', data: { email, displayName: email.split('@')[0], role: 'member' }, status: 202,
      })
    } else {
      await call(context, '/auth/request', { method: 'POST', data: { email }, status: 202 })
    }
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(await readDevelopmentLink(base, owner.request, email, state))
    await page.getByRole('button', { name: 'Confirm', exact: true }).click()
    await page.waitForURL(base + '/app')
    await page.getByRole('heading', { name: 'Current', exact: true }).waitFor()
    return page
  }
  const issueDraft = '/api/drafts/new-issue'
  const title = page => page.getByRole('textbox', { name: /^Title/ })
  const composer = page => page.getByRole('textbox', { name: 'Add a comment' })
  const drafts = page => page.getByRole('link', { name: 'Drafts', exact: true }).filter({ visible: true })
  const draftContents = async (context, path) => (await call(context, path)).value
  const waitForSave = (context, path, value) =>
    expect.poll(() => draftContents(context, path), { timeout: 12_000 }).toEqual(value)
  const waitForEmptyList = page => expect(page.getByText('No drafts.', { exact: true })).toBeVisible({ timeout: 12_000 })
  try {
    const authorEmail = 'draft-author@vector.test'
    const a = await signIn(first, authorEmail, true)
    const b = await signIn(second, authorEmail, false)
    const viewer = await signIn(other, 'draft-neighbor@vector.test', true)
    const [firstSession, secondSession, otherSession] = await Promise.all(contexts.map(context => call(context, '/api/session')))
    assert.equal(firstSession.role, 'member')
    assert.equal(firstSession.operatorId, secondSession.operatorId)
    assert.equal(otherSession.role, 'member')
    assert.notEqual(firstSession.operatorId, otherSession.operatorId)

    const options = await call(first, '/api/options')
    const labels = options.labels.slice(0, 2)
    assert.equal(labels.length, 2)
    const target = await call(first, '/api/issues', {
      method: 'POST', status: 201, data: { title: 'Draft discussion fixture', teamId },
    })
    const issuePath = '/app/issues/' + target.identifier
    const commentDraft = '/api/drafts/comments/' + target.identifier
    const titleText = 'Unpublished orchid issue'
    const commentText = 'Unpublished saffron comment'

    await a.goto(base + '/app/new-issue')
    await title(a).fill(titleText)
    await a.getByLabel(/^Team/).selectOption(teamId)
    await a.getByText('Optional context', { exact: true }).click()
    for (const label of labels) await a.getByRole('checkbox', { name: label.name, exact: true }).check()
    await expect.poll(() => draftContents(second, issueDraft), { timeout: 12_000 })
      .toMatchObject({ title: titleText, labelIds: labels.map(label => label.id), teamId })

    await a.goto(base + issuePath)
    await composer(a).fill(commentText)
    await waitForSave(second, commentDraft, commentText)

    await viewer.goto(base + '/app/search')
    for (const text of [titleText, commentText]) {
      const search = viewer.waitForResponse(response => {
        const url = new URL(response.url())
        return url.pathname === '/api/search' && url.searchParams.get('q') === text && response.status() === 200
      })
      await viewer.getByRole('searchbox', { name: 'Search workspace' }).fill(text)
      assert.ok(!(await (await search).text()).includes(text))
      await viewer.getByRole('heading', { name: 'No results' }).waitFor()
    }
    assert.equal(await draftContents(other, issueDraft), null)
    assert.equal(await draftContents(other, commentDraft), null)
    assert.deepEqual((await call(other, '/api/drafts')).drafts, [])
    const { token } = await call(other, '/api/settings/integrations/tokens', {
      method: 'POST', status: 201, data: { name: 'Draft privacy reader', scopes: ['issues:read'] },
    })
    const headers = { Authorization: 'Bearer ' + token }
    assert.ok(!JSON.stringify(await call(other, '/api/v1/issues/' + target.identifier, { headers })).includes(commentText))
    assert.ok(!JSON.stringify(await call(other, '/api/v1/issues?q=' + encodeURIComponent(titleText), { headers })).includes(titleText))
    assert.equal((await other.request.get(base + '/api/v1/drafts', { headers })).status(), 404)

    await drafts(viewer).click()
    await waitForEmptyList(viewer)
    await drafts(b).click()
    const commentLink = b.getByRole('link', { name: new RegExp('^Comment on ' + target.identifier) })
    await commentLink.click()
    await expect(composer(b)).toHaveValue(commentText)
    await drafts(b).click()
    await b.getByRole('button', { name: 'Discard comment on ' + target.identifier }).click()
    await expect(composer(a)).toHaveValue('', { timeout: 12_000 })
    await expect(commentLink).toHaveCount(0)
    await waitForSave(second, commentDraft, null)

    // A later save replaces the text in the other open editor.
    await composer(a).fill('Another unsent comment')
    await waitForSave(second, commentDraft, 'Another unsent comment')
    await b.goto(base + issuePath)
    await expect(composer(b)).toHaveValue('Another unsent comment')
    await composer(b).fill('Published from the second browser')
    await expect(composer(a)).toHaveValue('Published from the second browser', { timeout: 12_000 })
    await b.getByRole('button', { name: 'Add comment', exact: true }).click()
    await b.getByText('Published from the second browser', { exact: true }).waitFor()
    await expect(composer(a)).toHaveValue('', { timeout: 12_000 })
    await expect(composer(b)).toHaveValue('')
    await waitForSave(second, commentDraft, null)

    await drafts(a).click()
    await drafts(b).click()
    const issueLink = page => page.getByRole('link', { name: titleText, exact: true })
    await expect(issueLink(a)).toBeVisible()
    const item = b.getByRole('listitem').filter({ has: issueLink(b) })
    await expect(item).toContainText(options.teams.find(team => team.id === teamId).name)
    await expect(item.locator('time')).toHaveAttribute('datetime', /T/)
    await issueLink(b).click()
    await expect(title(b)).toHaveValue(titleText)
    await b.getByText('Optional context', { exact: true }).click()
    for (const label of labels)
      await expect(b.getByRole('checkbox', { name: label.name, exact: true })).toBeChecked()
    await b.getByRole('button', { name: 'Create issue', exact: true }).click()
    await b.waitForURL(/\/app\/issues\//)
    await b.getByRole('heading', { name: titleText, exact: true }).waitFor()
    await waitForEmptyList(a)
    await drafts(b).click()
    await waitForEmptyList(b)

    // The app remains open while offline. Reload with only the account draft
    // service unavailable to demonstrate that recovery came from this browser.
    await a.goto(base + '/app/new-issue')
    await expect(title(a)).toBeEnabled()
    await first.setOffline(true)
    const offlineTitle = 'Locally recovered orchid issue'
    await title(a).fill(offlineTitle)
    const draftService = /\/api\/drafts\/new-issue(?:\?|$)/
    await first.route(draftService, route => route.abort('internetdisconnected'))
    await first.setOffline(false)
    await a.reload()
    await expect(title(a)).toHaveValue(offlineTitle)
    await expect(title(a)).toBeEnabled()
    assert.equal(await draftContents(second, issueDraft), null)
    await first.unroute(draftService)
    await expect.poll(() => draftContents(second, issueDraft), { timeout: 12_000 })
      .toMatchObject({ title: offlineTitle })

    const project = options.projects[0]
    assert.ok(project, 'The workspace has a project for the first-issue entry point')
    await b.goto(base + '/app/new-issue?project=' + encodeURIComponent(project.id))
    await expect(title(b)).toHaveValue(offlineTitle)
    await b.getByText('Optional context', { exact: true }).click()
    await expect(b.getByLabel(/^Project/)).toHaveValue(project.id)

    await first.route(draftService, route => route.abort('internetdisconnected'))
    const localTitle = 'Edited while draft sync was unavailable'
    const accountTitle = 'Edited in the connected browser'
    await title(a).fill(localTitle)
    await title(b).fill(accountTitle)
    await expect.poll(() => draftContents(second, issueDraft), { timeout: 12_000 })
      .toMatchObject({ title: accountTitle })
    await first.unroute(draftService)
    await expect(title(a)).toHaveValue(accountTitle, { timeout: 12_000 })
    await a.reload()
    await expect(title(a)).toHaveValue(accountTitle)
    await a.getByRole('button', { name: 'Restore local edits' }).click()
    await expect(title(a)).toHaveValue(localTitle)
    await expect.poll(() => draftContents(second, issueDraft), { timeout: 12_000 })
      .toMatchObject({ title: localTitle })

    await first.route(draftService, route => route.abort('internetdisconnected'))
    await title(a).fill('Stale edit after discard')
    await drafts(b).click()
    await b.getByRole('button', { name: 'Discard ' + localTitle }).click()
    await waitForEmptyList(b)
    await b.goto(base + '/app/new-issue')
    const nextTitle = 'Started after a remote discard'
    await title(b).fill(nextTitle)
    await expect.poll(() => draftContents(second, issueDraft), { timeout: 12_000 })
      .toMatchObject({ title: nextTitle })
    await first.unroute(draftService)
    await expect(title(a)).toHaveValue(nextTitle, { timeout: 12_000 })
    await expect(a.getByRole('button', { name: 'Restore local edits' })).toHaveCount(0)
    await drafts(b).click()
    await b.getByRole('button', { name: 'Discard ' + nextTitle }).click()
    await waitForEmptyList(b)
    await expect(title(a)).toHaveValue('', { timeout: 12_000 })
    await waitForSave(second, issueDraft, null)
    assert.deepEqual(errors, [])
    record('ISSUE-028', 'Two independently signed-in browser contexts resume a title, two labels and a comment. Submission and discard clear both composers, offline edits remain recoverable after a conflicting save, discard blocks stale edits, and a second member finds nothing through search or native and bearer HTTP.')
  } finally {
    await Promise.all(contexts.map(context => context.close()))
  }
}
