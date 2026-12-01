import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { bootstrapOwner, createAdminRuntime } from './admin-runtime-support.mjs'
import { customerRequestsJourney } from './customer-requests-journey.mjs'

const runtime = createAdminRuntime(1440, [], { port: 16038, inspectorPort: 16039 })
const { base, sql } = runtime
const origin = { Origin: base }
let browser
try {
  runtime.initialize()
  await runtime.start()
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
  await bootstrapOwner(page, runtime)

  await page.getByRole('button', { name: 'Search' }).filter({ visible: true }).click()
  const palette = page.getByRole('dialog', { name: 'Command palette' })
  await palette.getByRole('textbox').fill('Create customer')
  await palette.getByRole('option', { name: /Create customer/ }).click()
  await page.waitForURL(base + '/app/customers/new')

  const name = 'Synthetic Acme'
  await page.getByLabel('Company name').fill(name)
  await page.getByLabel('Company domains').fill('acme.example\nacmecorp.example')
  await page.getByRole('combobox', { name: /^Owner/ }).selectOption({ label: runtime.config.FIRST_OWNER_NAME })
  await page.getByLabel('Tier').selectOption('Enterprise')
  await page.getByLabel('Employee count').fill('250')
  await page.getByLabel('Annual revenue (USD)').fill('120000')
  await page.getByRole('button', { name: 'Add contact' }).click()
  await page.getByLabel('Contact 1 name').fill('Synthetic Buyer')
  await page.getByLabel('Contact 1 email').fill('buyer@acme.example')
  const created = page.waitForResponse(response => response.url() === base + '/api/customers' && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Create customer' }).click()
  const receipt = await created
  assert.equal(receipt.status(), 201, await receipt.text())
  const { id } = await receipt.json()
  const door = '/api/customers/' + id
  const customerPage = base + '/app/customers/' + id
  await page.waitForURL(customerPage)
  await page.getByRole('heading', { name, exact: true }).waitFor()
  await page.getByRole('region', { name: 'Contacts' }).getByText('buyer@acme.example', { exact: false }).waitFor()

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Edit customer' }).click()
  await page.getByLabel('Annual revenue (USD)').fill('180000')
  await page.getByRole('button', { name: 'Save customer' }).click()
  const activity = page.getByRole('region', { name: 'Activity' })
  await activity.getByText(/changed from \$120,000 to \$180,000/).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.reload()
  await activity.getByText(/changed from \$120,000 to \$180,000/).waitFor()

  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.getByRole('navigation', { name: 'Workspace' }).filter({ visible: true }).getByRole('link', { name: 'Customers' }).click()
  await page.waitForURL(base + '/app/customers')
  await page.getByRole('link', { name: /Synthetic Acme.*180,000/ }).waitFor()
  await page.getByRole('link', { name: 'Create customer', exact: true }).click()
  await page.getByLabel('Company name').fill('Synthetic Duplicate')
  await page.getByLabel('Company domains').fill('ACME.EXAMPLE.')
  const duplicate = page.waitForResponse(response => response.url() === base + '/api/customers' && response.request().method() === 'POST')
  await page.getByRole('button', { name: 'Create customer' }).click()
  assert.equal((await duplicate).status(), 409)
  await page.getByRole('alert').filter({ hasText: 'A domain is already assigned' }).waitFor()

  await page.getByRole('button', { name: 'Search' }).filter({ visible: true }).click()
  await palette.getByRole('textbox').fill('Open Customers')
  await palette.getByRole('option', { name: /Open Customers/ }).click()
  await page.waitForURL(base + '/app/customers')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('link', { name: /Synthetic Acme.*250 employees.*180,000/ }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.setViewportSize({ width: 1440, height: 1000 })

  const teamId = sql('SELECT id FROM teams ORDER BY name LIMIT 1')[0].id
  async function inviteOperator(role, displayName) {
    const email = 'customer-' + role + '@roles.example'
    const invite = await page.request.post(base + '/api/settings/operators/invite', {
      headers: origin, data: { email, displayName, role, teamIds: [teamId] },
    })
    assert.equal(invite.status(), 202, 'Invitation refused with status ' + invite.status())
    const link = sql("SELECT json_extract(message,'$.text') AS text FROM rer_mail_development_outbox WHERE json_extract(message,'$.to[0]')='" + email + "' ORDER BY created_at DESC,sequence DESC LIMIT 1")[0].text.match(/https?:\/\/[^\s]+/)[0]
    const invited = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    await invited.goto(link)
    await invited.getByRole('button', { name: 'Confirm', exact: true }).click()
    await invited.waitForURL(base + '/app')
    return invited
  }

  const member = await inviteOperator('member', 'Request author')
  const session = await member.request.get(base + '/api/session')
  const { operatorId, role } = await session.json()
  assert.equal(role, 'member')
  const { first, second, added } = await customerRequestsJourney({
    page: member, owner: page, base, customerId: id, teamId, leadOperatorId: operatorId,
  })
  await member.close()

  const guest = await inviteOperator('guest', 'Synthetic Guest')
  assert.equal(await guest.getByRole('link', { name: 'Customers', exact: true }).count(), 0)
  await guest.getByRole('button', { name: 'Search' }).filter({ visible: true }).click()
  const guestPalette = guest.getByRole('dialog', { name: 'Command palette' })
  await guestPalette.getByRole('textbox').fill('customer')
  await guestPalette.locator('.command-palette__results[aria-busy="false"]').waitFor()
  assert.equal(await guestPalette.getByRole('option', { name: /^(Create customer|Open Customers)/ }).count(), 0)
  for (const url of [base + '/app/customers', base + '/app/customers/new', customerPage, base + '/api/customers', base + door]) {
    const denied = await guest.request.get(url, { maxRedirects: 0 })
    assert.equal(denied.status(), 403)
    assert.ok(!(await denied.text()).includes(name))
  }
  const edit = await guest.request.patch(base + door, {
    headers: origin, data: { expectedVersion: 2, annualRevenueUsd: 1 },
  })
  assert.equal(edit.status(), 403)
  const requestDoor = base + '/api/customer-requests'
  const target = { kind: 'issue', id: first.id }
  assert.equal((await guest.request.post(requestDoor, {
    headers: origin, data: { target, customer: { id }, words: 'Guest should not add this.' },
  })).status(), 403)
  assert.equal((await guest.request.patch(requestDoor + '/' + added.id, {
    headers: origin, data: { target, expectedVersion: 2 },
  })).status(), 403)
  assert.equal((await guest.request.get(requestDoor + '?kind=issue&id=' + second.id)).status(), 403)
  const moved = await page.request.get(requestDoor + '?kind=issue&id=' + second.id)
  assert.equal((await moved.json()).requests[0].id, added.id)
  console.log('[CUST-008] Member issue and project capture, inline creation, move, customer and work history, and Guest refusal passed.')
  const final = await page.request.get(base + door)
  assert.equal((await final.json()).annualRevenueUsd, 180000)
  console.log('[CUST-005] Customers list, palette creation, persisted revenue activity, duplicate 409 and Guest denial passed.')
} finally {
  try { await browser?.close() } finally { await runtime.stop() }
}
