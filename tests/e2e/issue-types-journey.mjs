import assert from 'node:assert/strict'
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
  assert.equal((await saved).status(), 200)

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
}
