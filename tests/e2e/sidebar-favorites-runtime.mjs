import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
import { freePort } from '@runeditrun/rer/adapter-settings'
import { bootstrapOwner, createAdminRuntime } from './admin-runtime-support.mjs'
import { beforePrivateNavigation, navigate } from './collaboration-navigation.mjs'
import { withOperatorClient } from './operator-request.mjs'
import { readDevelopmentLink } from './outbox-session.mjs'
import { invitePerson } from './settings-pane-support.mjs'

const runtime = createAdminRuntime(1440, [], { port: await freePort(), inspectorPort: 0 })
const { base, state } = runtime
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
const email = 'favorites-member@admin-runtime.test'
let browser

async function api(page, path, method = 'GET', data, status = 200) {
  return withOperatorClient(page.context(), async client => {
    const response = await client.fetch(base + '/api' + path, {
      method, headers: { Origin: base }, ...(data === undefined ? {} : { data }),
    })
    assert.equal(response.status(), status, method + ' ' + path + ': ' + await response.text())
    return response.json()
  })
}

async function confirm(page) {
  const link = await readDevelopmentLink(base, page.request, email, state)
  await page.goto(link)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await page.waitForURL(base + '/app')
}

const sidebar = page => page.getByRole('navigation', { name: 'Favorites', exact: true })
const rootList = page => sidebar(page).getByRole('list', { name: 'Favorites without a folder' })
const titles = list => list.locator('.favorite-title')

async function pin(page, path, title) {
  await navigate(page, base + path)
  await page.getByRole('button', { name: 'Add to favorites', exact: true }).click()
  await expect(sidebar(page).getByRole('link', { name: title, exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove from favorites', exact: true })).toBeVisible()
}

try {
  runtime.initialize()
  await runtime.start()
  browser = await chromium.launch({ executablePath, args: executablePath ? ['--no-sandbox'] : [] })
  const open = async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    const page = await context.newPage()
    page.setDefaultTimeout(20_000)
    return page
  }
  const owner = await open()
  await bootstrapOwner(owner, runtime)
  await navigate(owner, base + '/app/settings/people')
  const invited = await invitePerson(owner, { name: 'Favorites member', email, role: 'member' })
  assert.equal(invited.status(), 202)
  assert.equal(await invited.finished(), null)
  const first = await open()
  await confirm(first)

  const { operatorId: memberId } = await api(first, '/session')
  const { operatorId: ownerId } = await api(owner, '/session')
  const { teams } = await api(owner, '/settings/teams', 'POST', {
    name: 'Secure delivery', identifierPrefix: 'SECURE', isPrivate: true,
  })
  const privateTeam = teams.find(team => team.isPrivate)
  const publicTeam = teams.find(team => !team.isPrivate)
  const membership = '/settings/teams/' + privateTeam.id + '/members/' + memberId
  await api(owner, membership, 'PUT', { role: 'member' })
  const { projects: [project] } = await api(owner, '/settings/projects', 'POST', {
    name: 'Private shipment review', leadOperatorId: ownerId,
  })
  await api(owner, '/issues', 'POST', {
    title: 'Private shipment notes', teamId: privateTeam.id, projectId: project.id,
  }, 201)
  const issue = await api(owner, '/issues', 'POST', {
    title: 'Check delivery receipts', teamId: publicTeam.id, assigneeOperatorId: memberId,
  }, 201)
  const view = await api(first, '/views', 'POST', { name: 'Outgoing deliveries', query: {} }, 201)

  await pin(first, '/app/issues/' + issue.identifier, issue.title)
  await pin(first, '/app/projects/' + project.id, project.name)
  await pin(first, '/app/views/' + view.id, view.name)
  await expect(titles(rootList(first))).toHaveText([issue.title, project.name, view.name])
  await expect(rootList(first).getByRole('link', { name: issue.title + ' 1 unread' })).toBeVisible()
  const { items: [notice] } = await api(first, '/notifications')
  assert.equal(notice.identifier, issue.identifier)
  await api(first, '/notifications/' + notice.id + '/snooze', 'POST', { untilChange: true })
  await expect(rootList(first).getByRole('link', { name: issue.title, exact: true })).toBeVisible()
  await api(first, '/notifications/' + notice.id + '/unsnooze', 'POST', {})
  await expect(rootList(first).getByRole('link', { name: issue.title + ' 1 unread' })).toBeVisible()

  await sidebar(first).getByRole('button', { name: 'New folder' }).click()
  await sidebar(first).getByRole('textbox', { name: 'Folder name' }).fill('Daily review')
  await sidebar(first).getByRole('button', { name: 'Create folder' }).click()
  const viewActions = sidebar(first).getByLabel('Favorite actions for ' + view.name)
  await viewActions.press('Enter')
  await sidebar(first).getByRole('combobox', { name: 'Move to folder' }).selectOption({ label: 'Daily review' })
  const folderList = page => sidebar(page).getByRole('list', { name: 'Daily review' })
  await expect(titles(folderList(first))).toHaveText([view.name])

  const projectActions = sidebar(first).getByLabel('Favorite actions for ' + project.name)
  await projectActions.press('Enter')
  await sidebar(first).getByRole('button', { name: 'Move up' }).press('Enter')
  await expect(titles(rootList(first))).toHaveText([project.name, issue.title])
  assert.deepEqual(await api(owner, '/favorites'), { folders: [], items: [] })

  // A fresh browser context authenticates through its own magic link.
  const second = await open()
  await second.goto(base + '/signin')
  await second.getByLabel('Email', { exact: true }).fill(email)
  const sent = second.waitForResponse(r => new URL(r.url()).pathname === '/auth/request' && r.request().method() === 'POST')
  await second.getByRole('button', { name: 'Send sign-in link' }).click()
  assert.equal((await sent).status(), 202)
  await confirm(second)
  assert.equal((await api(second, '/session')).operatorId, memberId)
  await expect(titles(rootList(second))).toHaveText([project.name, issue.title])
  await beforePrivateNavigation(second, second.url())
  assert.equal((await second.reload()).status(), 200)
  await expect(titles(rootList(second))).toHaveText([project.name, issue.title])
  await expect(titles(folderList(second))).toHaveText([view.name])

  // Hold a real write response in transit while the owner revokes project
  // access. Once the refresh hides the project, the old reply must stay stale.
  const received = Promise.withResolvers()
  const release = Promise.withResolvers()
  await second.route('**/api/favorites', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    try {
      const response = await route.fetch()
      received.resolve(await response.json())
      await release.promise
      await route.fulfill({ response })
    } catch (error) {
      received.reject(error)
      throw error
    }
  })
  await sidebar(second).getByRole('button', { name: 'New folder' }).click()
  await sidebar(second).getByRole('textbox', { name: 'Folder name' }).fill('Later review')
  const submitted = second.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/favorites' && response.request().method() === 'POST')
  await sidebar(second).getByRole('button', { name: 'Create folder' }).click()
  try {
    const old = await Promise.race([received.promise, submitted])
    assert.ok(old.items.some(item => item.subjectId === project.id))
    await api(owner, membership, 'DELETE')
    await expect(titles(rootList(second))).toHaveText([issue.title])
    await second.evaluate(title => {
      window.revokedFavoriteShown = false
      new MutationObserver(records => {
        for (const record of records) {
          if ([...record.addedNodes].some(node => node.textContent?.includes(title))) {
            window.revokedFavoriteShown = true
          }
        }
      }).observe(document.querySelector('.app-sidebar .favorites-navigation'), { childList: true, subtree: true })
    }, project.name)
  } finally {
    release.resolve()
  }
  assert.equal((await submitted).status(), 200)
  await expect(sidebar(second).getByRole('textbox', { name: 'Folder name' })).toHaveCount(0)
  await expect(sidebar(second).locator('.favorites-folder > summary').filter({ hasText: /^Later review$/ })).toBeVisible()
  assert.equal(await second.evaluate(() => window.revokedFavoriteShown), false)
  await expect(second.locator('.favorites-navigation').getByText(project.name, { exact: true })).toHaveCount(0)
  const receipt = await api(second, '/favorites')
  assert.ok(!JSON.stringify(receipt).includes(project.name))
  assert.ok(!JSON.stringify(receipt).includes(project.id))
  assert.equal((await api(second, '/projects/' + project.id, 'GET', undefined, 404)).error, 'not_found')

  await beforePrivateNavigation(second, second.url())
  const document = await second.reload()
  assert.equal(document.status(), 200)
  assert.ok(!(await document.text()).includes(project.name))
  await second.setViewportSize({ width: 390, height: 844 })
  await second.getByText('Views & favorites', { exact: true }).click()
  await expect(titles(rootList(second))).toHaveText([issue.title])
  await expect(titles(folderList(second))).toHaveText([view.name])
  assert.ok(await second.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  console.log('[VIEW-010] pinned all three subjects, kept folder and keyboard order across sessions and reload, and hid the revoked private project')
} finally {
  await browser?.close()
  await runtime.stop()
}
