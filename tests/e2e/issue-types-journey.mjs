import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { beforePrivateNavigation } from './collaboration-navigation.mjs'

export async function issueTypesJourney({ page, runtime, team }) {
  async function open(path) {
    const url = runtime.base + path
    await beforePrivateNavigation(page, url)
    await page.goto(url)
  }
  await open(`/app/settings/teams/${team.id}/fields`)
  await page.getByRole('checkbox', { name: 'Enable issue types' }).check()
  await page.getByRole('group', { name: 'Bug', exact: true }).getByRole('checkbox', { name: 'Require Severity' }).check()
  const saved = page.waitForResponse(response => response.url().endsWith(`/api/settings/teams/${team.id}/issue-types`) && response.request().method() === 'PATCH')
  await page.getByRole('button', { name: 'Save issue types' }).click()
  const settingsReceipt = await saved
  assert.equal(settingsReceipt.status(), 200)
  const settings = (await settingsReceipt.json()).teams.find(entry => entry.id === team.id).issueTypes

  async function start(title, type) {
    await open('/app/new-issue')
    await page.getByRole('textbox', { name: /^Title/ }).fill(title)
    await page.getByRole('combobox', { name: /^Team/ }).selectOption(team.id)
    await page.getByRole('combobox', { name: 'Issue type', exact: true }).selectOption(type)
  }
  await start('Browser issue type Bug', 'bug')
  const severity = page.getByRole('combobox', { name: 'Issue Severity', exact: true })
  await page.getByRole('button', { name: 'Create issue', exact: true }).click()
  assert.equal(await severity.evaluate(select => select.validity.valueMissing), true)
  await severity.selectOption({ label: 'Serious' })
  await page.getByRole('button', { name: 'Create issue', exact: true }).click()
  await page.getByRole('heading', { name: 'Browser issue type Bug', exact: true }).waitFor()
  assert.equal(await page.getByRole('combobox', { name: 'Issue type', exact: true }).inputValue(), 'bug')

  await start('Browser issue type Feature', 'feature')
  await page.getByRole('button', { name: 'Create issue', exact: true }).click()
  await page.getByRole('heading', { name: 'Browser issue type Feature', exact: true }).waitFor()
  const type = page.getByRole('combobox', { name: 'Issue type', exact: true })
  await type.selectOption('bug')
  const saveType = page.getByRole('button', { name: 'Save type and fields' })
  assert.equal(await saveType.isDisabled(), true)
  await severity.selectOption({ label: 'Serious' })
  const waitForEdit = () => page.waitForResponse(response =>
    new URL(response.url()).pathname.startsWith('/api/issues/') && response.request().method() === 'PATCH')
  const typeSet = waitForEdit()
  await saveType.click()
  const typeResponse = await typeSet
  assert.equal(typeResponse.status(), 200)
  assert.equal((await typeResponse.json()).issueType, 'bug')
  const typeRestored = waitForEdit()
  await type.selectOption('feature')
  assert.equal((await typeRestored).status(), 200)

  await open('/app/issues?' + new URLSearchParams({ team: team.id, q: 'Browser issue type' }))
  await page.getByRole('combobox', { name: 'Group by', exact: true }).selectOption('type')
  for (const type of ['Bug', 'Feature']) {
    const group = page.locator('.issues-group').filter({ has: page.getByRole('heading', { name: type + ' 1', exact: true }) })
    await group.getByRole('button', { name: new RegExp('Browser issue type ' + type) }).waitFor()
  }

  await start('Draft issue type', 'bug')
  await severity.selectOption({ label: 'Serious' })
  const disabled = { ...settings, enabled: false }
  const changeSettings = async (expected, settings) => {
    const response = await page.request.patch(runtime.base + `/api/settings/teams/${team.id}/issue-types`, {
      headers: { origin: runtime.base }, data: { expected, settings },
    })
    assert.equal(response.status(), 200)
    await response.dispose()
  }
  await changeSettings(settings, disabled)
  await open('/app/new-issue')
  const removeType = page.getByRole('button', { name: 'Remove draft issue type' })
  await removeType.waitFor()
  const create = page.getByRole('button', { name: 'Create issue', exact: true })
  assert.equal(await create.isDisabled(), true)
  assert.equal(await page.getByRole('textbox', { name: /^Title/ }).inputValue(), 'Draft issue type')
  assert.equal(await severity.locator('option:checked').textContent(), 'Serious')
  await removeType.click()
  assert.equal(await create.isEnabled(), true)
  await changeSettings(disabled, settings)
  await create.click()
  await page.getByRole('heading', { name: 'Draft issue type', exact: true }).waitFor()
  assert.equal(await page.getByRole('combobox', { name: 'Issue type', exact: true }).inputValue(), '')

  await open('/app/settings/move-in')
  const panel = page.locator('#data')
  await panel.getByLabel('File format', { exact: true }).selectOption('jira-csv')
  await panel.getByLabel('Import source name', { exact: true }).fill('browser-jira-types')
  await panel.getByLabel('Issue export file', { exact: true }).setInputFiles({
    name: 'issue-types.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Issue id,Issue key,Summary,Issue Type\n501,BTYPE-1,Browser Jira Story,Story\n502,BTYPE-2,Browser Jira Bug,Bug\n'),
  })
  await panel.getByLabel('Default team', { exact: true }).selectOption(team.id)
  await panel.getByLabel('Default status', { exact: true }).selectOption(team.statuses.find(status => status.category === 'backlog').id)
  const mappings = panel.getByRole('group', { name: 'Jira issue type mappings' })
  for (const [source, target] of [['Story', 'feature'], ['Bug', 'bug']]) {
    await mappings.getByLabel('Jira issue type', { exact: true }).fill(source)
    await mappings.getByLabel('Issue type', { exact: true }).selectOption(target)
    if (target === 'bug') await mappings.getByLabel('Issue Severity', { exact: true }).selectOption({ label: 'Serious' })
    await mappings.getByRole('button', { name: 'Confirm issue type mapping' }).click()
  }
  const preview = page.waitForResponse(response => new URL(response.url()).pathname === '/api/data/import/preview')
  await panel.getByRole('button', { name: 'Preview import', exact: true }).click()
  const review = await (await preview).json()
  assert.equal(review.ready, true, JSON.stringify(review.errors))
  await panel.getByRole('button', { name: 'Apply reviewed run' }).click()
  await panel.locator('.import-runs').getByText(/Completed · .*2 source records/).waitFor()
  for (const [identifier, type] of [['BTYPE-1', 'feature'], ['BTYPE-2', 'bug']]) {
    const response = await page.request.get(runtime.base + '/api/issues/' + identifier)
    assert.equal(response.status(), 200)
    assert.equal((await response.json()).issueType, type)
    await response.dispose()
  }
}
