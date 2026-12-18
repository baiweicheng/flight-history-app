/** Fresh release UAT: exercise the installed-style app through its public UI using invented flights. */
import { expect, test, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const fixture = fileURLToPath(new URL('../fixtures/uat-four.json', import.meta.url))
const button = (page: Page, name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' })
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })
const tabs = (page: Page, name: string) =>
  page.getByRole('navigation').getByRole('button', { name, exact: true })
async function seed(page: Page, copies?: number) {
  await page.goto('/')
  await button(page, 'Settings').click()
  await button(page, 'Backup & export').click()
  const upload = page.locator('input[type=file]')
  if (!copies) await upload.setInputFiles(fixture)
  else {
    const archive = JSON.parse(readFileSync(fixture, 'utf8'))
    archive.flights = Array.from({ length: copies }, (_, i) => ({
      ...archive.flights[0],
      id: 'B0000000-0000-4000-8000-' + String(i + 1).padStart(12, '0'),
      notes: 'Synthetic backfill ' + String(i).padStart(4, '0'),
    }))
    archive.checksum = createHash('sha256').update(JSON.stringify(archive.flights)).digest('hex')
    await upload.setInputFiles({
      name: 'synthetic-history.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(archive)),
    })
  }
  await dialog(page, 'Review restore').getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(dialog(page, 'Backup & export').getByRole('status')).toContainText(
    'Restore complete',
  )
  await dialog(page, 'Backup & export').getByRole('button', { name: 'Back', exact: true }).click()
  await button(page, 'Done').click()
}

test('route details re-evaluate their membership after a flight is edited or a return is added', async ({
  page,
}) => {
  await seed(page)
  await tabs(page, 'Map').click()
  await button(page, /JFK ↔ LHR.*3 flights/).click()
  await button(page, 'View flights').first().click()
  await expect(page.locator('.flight-row')).toHaveCount(3)
  await page.locator('.flight-row').first().click()
  await button(page, 'Add return flight').click()
  await page.getByLabel('Departure date').fill('2023-12-15')
  await button(page, 'Save').click()
  await expect(dialog(page, 'Add return flight')).toHaveCount(0)
  await button(page, 'Back').click()
  await expect(page.locator('.flight-row')).toHaveCount(4)
  await page.locator('.flight-row').first().click()
  await button(page, 'Edit').click()
  await button(page, /^Choose to airport/).click()
  await page.getByRole('searchbox', { name: /search airports/iu }).fill('ATL')
  await page.getByTestId('airport-ATL').first().click()
  await button(page, 'Save').click()
  await expect(dialog(page, 'Edit flight')).toHaveCount(0)
  await button(page, 'Back').click()
  await expect(page.locator('.flight-row')).toHaveCount(3)
  await expect(page.locator('.flight-row').filter({ hasText: 'ATL' })).toHaveCount(0)
})

test('annual highlights track edits against their original year, even across reload', async ({
  page,
}) => {
  await seed(page)
  await tabs(page, 'Annual').click()
  await page.getByRole('combobox', { name: 'Summary year' }).selectOption('2024')
  await button(page, /Shortest flight/).click()
  await page.locator('.flight-row').first().click()
  await button(page, 'Edit').click()
  await page.getByLabel('Departure date').fill('2020-12-12')
  await button(page, 'Save').click()
  await expect(dialog(page, 'Edit flight')).toHaveCount(0)
  await button(page, 'Back').click()
  await expect(page.locator('.flight-row')).toHaveCount(1)
  await expect(page.locator('.flight-row')).not.toContainText('2020')
  await page.reload()
  await expect(page.locator('.flight-row')).toHaveCount(1)
  await expect(page.locator('.flight-row')).not.toContainText('2020')
  await button(page, 'Back').click()
  await expect(page.getByRole('combobox', { name: 'Summary year' })).toHaveValue('2024')
})

test('a large journal shows a bounded first page; opening details and returning restores list position and focus', async ({
  page,
}) => {
  await seed(page, 360)
  await tabs(page, 'Flights').click()
  await expect(page.getByRole('heading', { name: '360 flights' })).toBeVisible()
  const rows = page.locator('.flight-row')
  const count = await rows.count()
  expect(count).toBeGreaterThanOrEqual(20)
  expect(count).toBeLessThanOrEqual(100)
  await button(page, /show more flights/i).click()
  await expect(rows).toHaveCount(count * 2)
  const row = rows.nth(count + 8)
  await row.scrollIntoViewIfNeeded()
  await row.focus()
  const before = await page.evaluate(() => window.scrollY)
  expect(before).toBeGreaterThan(1000)
  await row.press('Enter')
  await expect(button(page, 'Edit')).toBeVisible()
  await button(page, 'Back').click()
  await expect(rows).toHaveCount(count * 2)
  await expect(row).toBeFocused()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before - 160)
  await page.getByRole('searchbox').fill('backfill 0359')
  await expect(rows).toHaveCount(1)
})
