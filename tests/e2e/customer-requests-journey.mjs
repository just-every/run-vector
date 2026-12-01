import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { beforePrivateNavigation } from './collaboration-navigation.mjs'

export async function customerRequestsJourney({ page, owner, base, customerId, teamId, leadOperatorId }) {
  const requestsDoor = base + '/api/customer-requests'
  async function create(path, data, status = 201) {
    const response = await owner.request.post(base + '/api' + path, { headers: { Origin: base }, data })
    assert.equal(response.status(), status, await response.text())
    return response.json()
  }
  async function open(path) {
    await beforePrivateNavigation(page, base + path)
    await page.goto(base + path)
    await expect(page.getByRole('button', { name: 'Sign out', exact: true }).filter({ visible: true })).toBeEnabled()
  }
  async function saveRequest(words) {
    const form = page.getByRole('form', { name: 'Add customer request' })
    await form.getByLabel('Customer’s words').fill(words)
    const pending = page.waitForResponse(response => response.url() === requestsDoor && response.request().method() === 'POST')
    await form.getByRole('button', { name: 'Save request' }).click()
    const response = await pending
    assert.equal(response.status(), 201, await response.text())
    return response.json()
  }

  const projectName = 'Synthetic export rollout'
  const { projects } = await create('/settings/projects', { name: projectName, leadOperatorId }, 200)
  const project = projects.find(item => item.name === projectName)
  const first = await create('/issues', { title: 'Synthetic report exports', teamId, projectId: project.id })
  const second = await create('/issues', { title: 'Synthetic billing exports', teamId })
  const issuePath = '/app/issues/' + first.identifier
  const projectPath = '/app/projects/' + project.id
  const text = 'We need a **CSV export** every Friday.'
  const projectText = 'Please let our support team try this first.'
  const inlineText = 'Our procurement team needs a rollout date.'

  await open(issuePath)
  const customers = page.getByRole('region', { name: 'Customers', exact: true })
  await expect(customers.getByRole('button', { name: 'Add customer request' })).toBeVisible()
  await page.keyboard.press(process.platform === 'darwin' ? 'Control+r' : 'Alt+Shift+R')
  const form = page.getByRole('form', { name: 'Add customer request' })
  await expect(form).toBeVisible()
  await form.getByRole('combobox', { name: /^Customer/ }).selectOption(customerId)
  await form.getByLabel('Contact name (optional)').fill('Synthetic Buyer')
  await form.getByLabel('Contact email (optional)').fill('buyer@acme.example')
  await form.getByLabel('Source link (optional)').fill('https://acme.example/notes/export')
  const added = await saveRequest(text)
  const quote = customers.getByText('We need a CSV export every Friday.')
  await expect(quote.locator('strong')).toHaveText('CSV export')
  await expect(customers.getByText('Request author', { exact: false })).toBeVisible()
  const history = page.locator('details.issue-history')
  await history.locator('summary').click()
  await expect(history.getByText('Added a customer request')).toBeVisible()

  await open(projectPath)
  await customers.getByRole('button', { name: 'Add customer request' }).click()
  await expect(form).toBeVisible()
  await form.getByRole('combobox', { name: /^Customer/ }).selectOption(customerId)
  await saveRequest(projectText)
  await expect(customers.getByText(projectText)).toBeVisible()
  await expect(customers.getByText('We need a CSV export every Friday.')).toBeVisible()
  await expect(customers.getByRole('heading')).toHaveText('Customers · 1')
  const projectActivity = page.getByRole('heading', { name: 'Project activity' }).locator('..')
  await expect(projectActivity.getByText('Added a customer request')).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await customers.getByRole('button', { name: 'Add customer request' }).click()
  await form.getByRole('combobox', { name: /^Customer/ }).selectOption('new')
  await form.getByLabel('Company name').fill('Synthetic Initech')
  await form.getByLabel('Company domains').fill('initech.example')
  await saveRequest(inlineText)
  await expect(customers.getByRole('heading')).toHaveText('Customers · 2')
  const initech = customers.getByRole('link', { name: 'Synthetic Initech' })
  const initechPath = await initech.getAttribute('href')
  await expect(customers.getByText(inlineText)).toBeVisible()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)

  await page.setViewportSize({ width: 1440, height: 1000 })
  await open(issuePath)
  await customers.getByRole('button', { name: 'Move request' }).click()
  const move = page.getByRole('form', { name: 'Move customer request' })
  await move.getByLabel('Find an issue or project').fill(second.identifier)
  await move.getByLabel('Move to').selectOption(second.id)
  const moved = page.waitForResponse(response => response.url() === requestsDoor + '/' + added.id && response.request().method() === 'PATCH')
  await move.getByRole('button', { name: 'Move request' }).click()
  assert.equal((await moved).status(), 200)
  await expect(customers.getByText('We need a CSV export every Friday.')).toHaveCount(0)
  await history.locator('summary').click()
  await expect(history.getByText('Moved a customer request away')).toBeVisible()

  await open('/app/issues/' + second.identifier)
  await expect(customers.getByText('We need a CSV export every Friday.')).toBeVisible()
  await expect(customers.getByRole('link', { name: 'Source link' })).toHaveAttribute('href', 'https://acme.example/notes/export')
  await history.locator('summary').click()
  await expect(history.getByText('Moved a customer request here')).toBeVisible()

  await open('/app/customers/' + customerId)
  const customerRequests = page.getByRole('region', { name: 'Customer requests', exact: true })
  await expect(customerRequests.getByText(projectText)).toBeVisible()
  await expect(customerRequests.getByText('We need a CSV export every Friday.')).toBeVisible()
  await expect(customerRequests.getByRole('link', { name: new RegExp(second.identifier) })).toBeVisible()
  await expect(customerRequests.getByRole('link', { name: new RegExp(first.identifier) })).toHaveCount(0)
  const customerActivity = page.getByRole('region', { name: 'Activity', exact: true })
  await expect(customerActivity.getByText('Moved a request to', { exact: false }).filter({ hasText: second.identifier })).toBeVisible()
  await expect(customerActivity.getByText('Added a request to', { exact: false }).filter({ hasText: projectName })).toBeVisible()
  await open(initechPath)
  await expect(customerRequests.getByText(inlineText)).toBeVisible()
  await expect(customerActivity.getByRole('link', { name: projectName })).toBeVisible()

  return { first, second, added }
}
