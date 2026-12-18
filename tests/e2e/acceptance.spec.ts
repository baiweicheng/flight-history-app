/** Production UI acceptance. Only the two checked-in, entirely synthetic fixtures are used. */
import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const fixture = (name: string) =>
  fileURLToPath(new URL(`../fixtures/${name}.json`, import.meta.url))
const tab = (p: Page, name: string) =>
  p.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true })
const b = (p: Page, name: string | RegExp) =>
  p.getByRole('button', { name, exact: typeof name === 'string' })
const modal = (p: Page, name: string) => p.getByRole('dialog', { name, exact: true })
async function open(p: Page) {
  await p.goto('/')
  await expect(tab(p, 'Overview')).toBeVisible()
}
async function transfer(p: Page) {
  await b(p, 'Settings').click()
  await b(p, 'Backup & export').click()
  await expect(modal(p, 'Backup & export')).toBeVisible()
}
async function leaveTransfer(p: Page) {
  await modal(p, 'Backup & export').getByRole('button', { name: 'Back', exact: true }).click()
  await modal(p, 'Settings').getByRole('button', { name: 'Done', exact: true }).click()
  await expect(p.locator('dialog[open]')).toHaveCount(0)
}
async function upload(p: Page, name: string) {
  await p.locator('input[type=file]').setInputFiles(fixture(name))
  await expect(modal(p, 'Review restore')).toBeVisible()
}
async function restore(p: Page, replace = false) {
  const review = modal(p, 'Review restore')
  await review.getByRole('button', { name: replace ? 'Replace' : 'Merge', exact: true }).click()
  await review.getByRole('button', { name: 'Restore', exact: true }).click()
  if (replace)
    await modal(p, 'Replace the current log?').getByRole('button', { name: 'Replace log' }).click()
  await expect(modal(p, 'Backup & export').getByRole('status')).toContainText('Restore complete')
}
async function seed(p: Page, name = 'uat-four') {
  await open(p)
  await transfer(p)
  await upload(p, name)
  await restore(p)
  await leaveTransfer(p)
}
async function metrics(p: Page, flights: string, time: string, airports: string, dist: string) {
  await expect(p.getByTestId('metricFlights').locator('strong')).toHaveText(flights)
  await expect(p.getByTestId('metricTime').locator('strong')).toHaveText(time)
  await expect(p.getByTestId('metricAirports').locator('strong')).toHaveText(airports)
  await expect(p.getByTestId('totalDistance')).toHaveText(dist)
}
async function pick(p: Page, field: 'from' | 'to', code: string) {
  await b(p, new RegExp(`^Choose ${field} airport`, 'i')).click()
  await p.getByRole('searchbox', { name: /search airports/i }).fill(code)
  await p.getByTestId(`airport-${code}`).first().click()
}
async function downloaded(p: Page, action: string) {
  const tr = modal(p, 'Backup & export')
  await tr.getByRole('button', { name: action, exact: true }).click()
  await expect(tr.getByRole('status')).toContainText('Export prepared')
  const [dl] = await Promise.all([
    p.waitForEvent('download'),
    tr.getByRole('button', { name: 'Download file', exact: true }).click(),
  ])
  return await readFile((await dl.path())!, 'utf8')
}

test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'en-US',
  timezoneId: 'America/New_York',
})

test('fresh install: no seeded flights, home-screen metadata, full offline shell plus 44px navigation targets', async ({
  page: p,
}) => {
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  await open(p)
  await expect(p.getByRole('heading', { name: 'Your story starts here' })).toBeVisible()
  await expect(p.locator('meta[name=viewport]')).toHaveAttribute('content', /viewport-fit=cover/)
  await expect(p.locator('meta[name=apple-mobile-web-app-capable]')).toHaveAttribute(
    'content',
    'yes',
  )
  const touch = await p.locator('link[rel=apple-touch-icon]').getAttribute('href')
  expect((await p.request.get(touch!)).ok()).toBeTruthy()
  const manifest = await (
    await p.request.get((await p.locator('link[rel=manifest]').getAttribute('href')) as string)
  ).json()
  expect(manifest.display).toBe('standalone')
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(
    expect.arrayContaining(['192x192', '512x512']),
  )
  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 45000 })
  const paths = await p.evaluate(async () => {
    const keys = await caches.keys()
    return (
      await Promise.all(
        keys.map(async (k) =>
          (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname),
        ),
      )
    ).flat()
  })
  expect(paths).toEqual(
    expect.arrayContaining(['/index.html', '/data/airports.json', '/data/world.json']),
  )
  const targets = await p
    .locator('.toolbar button,.tabbar button')
    .evaluateAll((ns) =>
      ns.map((e) => [e.getBoundingClientRect().width, e.getBoundingClientRect().height]),
    )
  expect(targets).toHaveLength(6)
  expect(targets.every((pair) => Math.min(...pair) >= 44)).toBe(true)
  expect(errors).toEqual([])
})

test('the original Swift v1 backup imports, displays its correction, and round-trips its complete evidence', async ({
  page: p,
}) => {
  await seed(p, 'native-v1')
  await expect(p.getByTestId('metricTime').locator('strong')).toHaveText('2h 8m')
  await tab(p, 'Flights').click()
  await p.locator('.flight-row').click()
  await expect(p.getByText('Feb 29, 2000', { exact: true }).first()).toBeVisible()
  await expect(p.getByText('Your airborne time', { exact: false })).toBeVisible()
  await tab(p, 'Overview').click()
  await transfer(p)
  const original = JSON.parse(await readFile(fixture('native-v1'), 'utf8')),
    again = JSON.parse(await downloaded(p, 'Export lossless backup'))
  expect(again.flights).toEqual(original.flights)
  expect(again.checksum).toBe(original.checksum)
})

test('known metrics, inclusive shared date boundaries, two-token search, annual drill and independent reentry', async ({
  page: p,
}) => {
  await seed(p)
  await metrics(p, '4', '6h 30m', '3', '31,092 mi')
  for (const name of ['metricFlights', 'metricTime', 'metricAirports']) {
    const q = await p.getByTestId(name).boundingBox()
    expect(q).not.toBeNull()
    expect(q!.y + q!.height).toBeLessThanOrEqual(844)
    expect(q!.x + q!.width).toBeLessThanOrEqual(390)
  }
  await b(p, /^Date range/).click()
  await b(p, 'Custom dates').click()
  await p.getByLabel('From', { exact: true }).fill('2024-12-31')
  await p.getByLabel('Through', { exact: true }).fill('2024-01-01')
  await expect(b(p, 'Apply custom range')).toBeDisabled()
  await p.getByLabel('From', { exact: true }).fill('2024-01-01')
  await p.getByLabel('Through', { exact: true }).fill('2024-12-31')
  await b(p, 'Apply custom range').click()
  await metrics(p, '2', '3h 45m', '3', '18,655 mi')
  await tab(p, 'Flights').click()
  await expect(p.locator('.flight-row')).toHaveCount(2)
  await p.getByRole('searchbox').fill('UAT UA1002')
  await expect(p.locator('.flight-row')).toHaveCount(1)
  await tab(p, 'Map').click()
  await expect(p.getByRole('heading', { name: '2 flights · 2 routes' })).toBeVisible()
  await tab(p, 'Annual').click()
  const year = p.getByRole('combobox', { name: 'Summary year' }),
    current = String(await p.evaluate(() => new Date().getFullYear()))
  await expect(year).toHaveValue(current)
  await year.selectOption('2024')
  await metrics(p, '2', '3h 45m', '3', '18,655 mi')
  await expect(p.getByRole('list', { name: 'Flights by month' }).getByRole('listitem')).toHaveCount(
    12,
  )
  await b(p, /Shortest flight/).click()
  await expect(p.locator('.flight-row')).toHaveCount(1)
  await b(p, 'Back').click()
  await expect(year).toHaveValue('2024')
  await tab(p, 'Overview').click()
  await metrics(p, '2', '3h 45m', '3', '18,655 mi')
  await tab(p, 'Annual').click()
  await expect(year).toHaveValue(current)
})

test('mapped routes group reversed directions, retain zoom, and support Undo inside their drill-down', async ({
  page: p,
}) => {
  await seed(p)
  await tab(p, 'Map').click()
  await b(p, /JFK ↔ LHR.*3 flights/).click()
  const map = p.getByTestId('routeMap'),
    img = map.getByRole('img')
  await map.getByRole('button', { name: 'Zoom in' }).click()
  await expect(img).toHaveAttribute('aria-label', /Zoom \d+ percent/)
  await p.waitForTimeout(325) // The camera has a 240ms eased transition; compare only the settled transform.
  const zoom = await img.getAttribute('aria-label')
  await tab(p, 'Overview').click()
  await tab(p, 'Map').click()
  await expect(img).toHaveAttribute('aria-label', zoom!)
  await b(p, 'View flights').first().click()
  await expect(p.locator('.flight-row')).toHaveCount(3)
  await p.locator('.flight-row').first().click()
  await b(p, 'Delete flight').click()
  await modal(p, 'Delete this flight?').getByRole('button', { name: 'Delete flight' }).click()
  await b(p, 'Undo').click()
  await expect(p.locator('.flight-row')).toHaveCount(3)
})

test('live picker, retained backfill date, nonblocking duplicates and durable edits', async ({
  page: p,
}) => {
  await open(p)
  await b(p, 'Add a flight').first().click()
  await expect(b(p, 'Save')).toBeDisabled()
  await pick(p, 'from', 'JFK')
  await pick(p, 'to', 'JFK')
  await expect(b(p, 'Save')).toBeDisabled()
  await pick(p, 'to', 'LHR')
  await p.getByLabel('Departure date').fill('2022-03-01')
  await b(p, /More details/).click()
  await p.getByPlaceholder('Notes').fill('UAT marker')
  await b(p, 'Save and add another').click()
  await expect(p.getByRole('status').filter({ hasText: 'Ready for the next' })).toBeVisible()
  await expect(p.getByLabel('Departure date')).toHaveValue('2022-03-01')
  await expect(b(p, 'Save')).toBeDisabled()
  await pick(p, 'from', 'JFK')
  await pick(p, 'to', 'LHR')
  await expect(p.getByText(/already logged/)).toBeVisible()
  await b(p, 'Save').click()
  await tab(p, 'Flights').click()
  await p.getByRole('searchbox').fill('UAT marker')
  await p.locator('.flight-row').click()
  await b(p, 'Edit').click()
  await b(p, /Swap airports/).click()
  await p.getByPlaceholder('Notes').fill('durable marker')
  await b(p, 'Save').click()
  await expect(p.getByRole('heading', { name: 'LHR → JFK' })).toBeVisible()
  await b(p, 'Add return flight').click()
  await expect(b(p, /Choose from airport, JFK/)).toBeVisible()
  await expect(b(p, /Choose to airport, LHR/)).toBeVisible()
  await p.getByLabel('Departure date').fill('2022-03-04')
  await b(p, 'Save').click()
  await expect(modal(p, 'Add return flight')).toHaveCount(0)
  await tab(p, 'Overview').click()
  await expect(p.getByTestId('metricFlights').locator('strong')).toHaveText('3')
  await p.reload()
  await tab(p, 'Flights').click()
  await p.getByRole('searchbox').fill('durable marker')
  await expect(p.locator('.flight-row')).toHaveText(/LHR → JFK/)
})

test('bad checksums are non-destructive; replacement is previewed, confirmed, and recoverable; CSV is safe', async ({
  page: p,
}) => {
  await seed(p)
  await transfer(p)
  const original = JSON.parse(await readFile(fixture('uat-four'), 'utf8'))
  await p
    .locator('input[type=file]')
    .setInputFiles({
      name: 'bad.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...original, checksum: '0'.repeat(64) })),
    })
  await expect(modal(p, 'Backup & export').getByRole('alert')).toBeVisible()
  await expect(p.getByRole('heading', { name: 'Export all 4 flights' })).toBeVisible()
  const csv = await downloaded(p, 'Export CSV')
  expect(csv).toContain(`"'=2+3; synthetic`)
  await upload(p, 'native-v1')
  await restore(p, true)
  await expect(p.getByRole('heading', { name: 'Export all 1 flights' })).toBeVisible()
  await b(p, /^Recover log/).click()
  await restore(p, true)
  await leaveTransfer(p)
  await metrics(p, '4', '6h 30m', '3', '31,092 mi')
})

test('Back dismisses the inner sheet, restores focus, and does not silently discard a dirty draft', async ({
  page: p,
}) => {
  await open(p)
  await tab(p, 'Flights').click()
  await b(p, 'Add a flight').first().click()
  const form = modal(p, 'Add a flight')
  await b(p, /More details/).click()
  await form.getByPlaceholder('Notes').fill('uncommitted synthetic entry')
  const choose = b(p, /^Choose to airport/)
  await choose.click()
  await expect(modal(p, 'To airport')).toBeVisible()
  await p.evaluate(() => history.back())
  await expect(modal(p, 'To airport')).toHaveCount(0)
  await expect(choose).toBeFocused()
  await p.evaluate(() => history.back())
  const discard = modal(p, 'Discard unsaved changes?')
  await expect(discard).toBeVisible()
  await discard.getByRole('button', { name: 'Keep editing' }).click()
  await expect(form.getByPlaceholder('Notes')).toHaveValue('uncommitted synthetic entry')
  await p.keyboard.press('Escape')
  await discard.getByRole('button', { name: 'Discard changes' }).click()
  await expect(form).toHaveCount(0)
  await expect(p.getByRole('heading', { name: 'Your flights' })).toBeVisible()
})
