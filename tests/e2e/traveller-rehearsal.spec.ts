// A release rehearsal using only normal user controls and the shipped airport catalog.
// The second context starts with completely empty browser storage, like a second phone.
import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
const b = (p: Page, name: string | RegExp) =>
  p.getByRole('button', { name, exact: typeof name === 'string' })
const sheet = (p: Page, name: string) => p.getByRole('dialog', { name, exact: true })
const tab = (p: Page, name: string) =>
  p.getByRole('navigation').getByRole('button', { name, exact: true })
async function pick(p: Page, end: string, code: string, city: string) {
  await b(p, new RegExp('^Choose ' + end + ' airport', 'i')).click()
  await p.getByRole('searchbox').fill(code)
  const match = p
    .getByTestId('airport-' + code)
    .filter({ hasText: city })
    .first()
  await match.click()
}
async function transfer(p: Page) {
  await b(p, 'Settings').click()
  await b(p, 'Backup & export').click()
}
async function closeTransfer(p: Page) {
  await sheet(p, 'Backup & export').getByRole('button', { name: 'Back', exact: true }).click()
  await sheet(p, 'Settings').getByRole('button', { name: 'Done', exact: true }).click()
}
test('traveller rehearses a year-end round trip, verifies totals and takes the actual backup to a fresh device profile', async ({
  browser,
  page: p,
  baseURL,
}) => {
  const errors: string[] = []
  const noteErrors = (page: Page) => page.on('pageerror', (err) => errors.push(err.message))
  noteErrors(p)
  await p.goto('/')
  await expect(p.getByRole('heading', { name: 'Your story starts here' })).toBeVisible()
  await b(p, 'Settings').click()
  await expect(p.getByText('Flightbook 2.0.1', { exact: true })).toBeVisible()
  await expect(sheet(p, 'Settings').getByRole('status')).toContainText('Ready for offline use', {
    timeout: 45000,
  })
  await b(p, 'Done').click()
  await b(p, 'Add a flight').first().click()
  await pick(p, 'from', 'ATL', 'Atlanta')
  await pick(p, 'to', 'BOS', 'Boston')
  await p.getByLabel('Departure date').fill('2023-12-31')
  await b(p, /More details/).click()
  await p.getByPlaceholder('Notes').fill('Invented family trip')
  await b(p, 'Save').click()
  await expect(p.getByTestId('metricTime').locator('strong')).toHaveText('2h 10m')
  await tab(p, 'Flights').click()
  await p.getByRole('searchbox').fill('family trip')
  await p.locator('.flight-row').click()
  await b(p, 'Add return flight').click()
  await p.getByLabel('Departure date').fill('2024-01-07')
  await b(p, 'Save').click()
  await expect(sheet(p, 'Add return flight')).toHaveCount(0)
  await tab(p, 'Overview').click()
  // Independent spherical-law-of-cosines result: KATL–KBOS is 1,521.2255 km.
  // Two individual estimates are 130 min each, excluding taxi.
  await expect(p.getByTestId('totalDistance')).toHaveText('1,890 mi')
  await expect(p.getByTestId('metricTime').locator('strong')).toHaveText('4h 20m')
  await expect(p.getByTestId('metricAirports').locator('strong')).toHaveText('2')
  await tab(p, 'Map').click()
  await b(p, /ATL ↔ BOS.*2 flights/).click()
  await b(p, 'View flights').first().click()
  await expect(p.locator('.flight-row')).toHaveCount(2)
  await tab(p, 'Annual').click()
  await p.getByLabel('Summary year').selectOption('2024')
  await expect(p.getByTestId('metricFlights').locator('strong')).toHaveText('1')
  await expect(
    p.getByRole('list', { name: 'Flights by month' }).getByRole('listitem').first(),
  ).toHaveAccessibleName('January: 1 flight')
  await transfer(p)
  await b(p, 'Export lossless backup').click()
  await expect(sheet(p, 'Backup & export').getByRole('status')).toContainText('Export prepared')
  const dl = p.waitForEvent('download')
  await b(p, 'Download file').click()
  const file = await readFile((await (await dl).path())!)
  const backup = JSON.parse(file.toString('utf8'))
  expect(backup.flights).toHaveLength(2)
  const fresh = await browser.newContext({
    baseURL,
    locale: 'en-US',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    timezoneId: 'Pacific/Honolulu',
  })
  try {
    const q = await fresh.newPage()
    noteErrors(q)
    await q.goto('/')
    await expect(q.getByRole('heading', { name: 'Your story starts here' })).toBeVisible()
    await transfer(q)
    await q
      .locator('input[type=file]')
      .setInputFiles({ name: 'my-flightbook.json', mimeType: 'application/json', buffer: file })
    await sheet(q, 'Review restore').getByRole('button', { name: 'Restore', exact: true }).click()
    await expect(sheet(q, 'Backup & export').getByRole('status')).toContainText('Restore complete')
    await closeTransfer(q)
    await expect(q.getByTestId('totalDistance')).toHaveText('1,890 mi')
    await expect(q.getByTestId('metricTime').locator('strong')).toHaveText('4h 20m')
    await tab(q, 'Flights').click()
    await expect(q.locator('.flight-row')).toHaveCount(2)
    await expect(q.locator('.flight-row').first()).toContainText('Jan 7, 2024')
    await expect(q.locator('.flight-row').last()).toContainText('Dec 31, 2023')
    await b(q, 'Settings').click()
    await q.getByRole('combobox', { name: 'Distance', exact: true }).selectOption('Kilometers')
    await b(q, 'Done').click()
    await q.reload()
    await tab(q, 'Overview').click()
    await expect(q.getByTestId('totalDistance')).toHaveText('3,042 km')
  } finally {
    await fresh.close()
  }
  expect(errors).toEqual([])
})
