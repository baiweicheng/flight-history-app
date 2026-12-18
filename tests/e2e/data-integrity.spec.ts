import { test, expect, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
const modal = (p: Page, name: string) => p.getByRole('dialog', { name, exact: true })
const fixture = (name: string) =>
  fileURLToPath(new URL('../fixtures/' + name + '.json', import.meta.url))
async function transfer(p: Page) {
  await button(p, 'Settings').click()
  await button(p, 'Backup & export').click()
}
async function importFile(p: Page, name: string) {
  await p.locator('input[type=file]').setInputFiles(fixture(name))
  await expect(modal(p, 'Review restore')).toBeVisible()
}
async function initial(p: Page, name: string) {
  await p.goto('/')
  await transfer(p)
  await importFile(p, name)
  await modal(p, 'Review restore').getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(modal(p, 'Backup & export').getByRole('status')).toContainText('Restore complete')
  await modal(p, 'Backup & export').getByRole('button', { name: 'Back', exact: true }).click()
  await modal(p, 'Settings').getByRole('button', { name: 'Done', exact: true }).click()
}
async function active(p: Page) {
  await p.bringToFront()
  // Headless WebKit/Chromium need not dispatch a real OS foreground event.
  // Trigger the normal app resume handler and wait for the *UI* to reflect its re-read.
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
}
test('a confirmed delete never erases a change made in another window after the warning was opened', async ({
  page: a,
  context,
}) => {
  await initial(a, 'native-v1')
  await button(a, 'Flights').click()
  await a.locator('.flight-row').click()
  await button(a, 'Delete flight').click()
  const b = await context.newPage()
  await b.goto('/')
  await button(b, 'Flights').click()
  await b.locator('.flight-row').click()
  await button(b, 'Edit').click()
  await b.getByPlaceholder('Notes').fill('Updated by the second window')
  await button(b, 'Save').click()
  await expect(b.getByText('Updated by the second window', { exact: true })).toBeVisible()
  await active(a)
  await expect(a.getByText('Updated by the second window', { exact: true })).toBeAttached()
  await modal(a, 'Delete this flight?')
    .getByRole('button', { name: 'Delete flight', exact: true })
    .click()
  await expect(a.getByRole('alert')).toContainText(/changed|reopen/i, { timeout: 3000 })
  await b.reload()
  await expect(b.getByText('Updated by the second window', { exact: true })).toBeVisible()
})
test('Replace refuses a changed log even after a foreground refresh while final confirmation is open', async ({
  page: a,
  context,
}) => {
  await initial(a, 'native-v1')
  await transfer(a)
  await importFile(a, 'native-v1')
  const review = modal(a, 'Review restore')
  await review.getByRole('button', { name: 'Replace', exact: true }).click()
  await review.getByRole('button', { name: 'Restore', exact: true }).click()
  const b = await context.newPage()
  await initial(b, 'uat-four')
  await active(a)
  await expect(a.getByTestId('metricFlights').locator('strong')).toHaveText('5')
  await modal(a, 'Replace the current log?').getByRole('button', { name: 'Replace log' }).click()
  await expect(modal(a, 'Replace the current log?').getByRole('alert')).toContainText(
    /changed|reopen/i,
    { timeout: 3000 },
  )
  await b.reload()
  await expect(b.getByTestId('metricFlights').locator('strong')).toHaveText('5')
})
test('an old prepared download does not remain after restoring a different log', async ({
  page: p,
}) => {
  await initial(p, 'native-v1')
  await transfer(p)
  await button(p, 'Export lossless backup').click()
  await expect(button(p, 'Download file')).toBeVisible()
  await importFile(p, 'uat-four')
  await modal(p, 'Review restore').getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(modal(p, 'Backup & export').getByRole('status')).toContainText('Restore complete')
  await expect(button(p, 'Download file')).toHaveCount(0, { timeout: 3000 })
})

test.describe('date-line logging', () => {
  test.use({ timezoneId: 'Pacific/Honolulu', locale: 'en-US' })
  test('a past Tokyo–Honolulu leg on a later local day can be logged, filtered and found in its New Year', async ({
    page: p,
  }) => {
    await p.clock.setFixedTime(new Date('2026-12-31T23:00:00Z'))
    await p.goto('/')
    await p.getByLabel('Add a flight', { exact: true }).click()
    for (const [field, code] of [
      ['from', 'HND'],
      ['to', 'HNL'],
    ]) {
      await p
        .getByRole('button', { name: new RegExp('^Choose ' + field + ' airport', 'i') })
        .click()
      await p.getByRole('searchbox', { name: /search airports/i }).fill(code)
      await p
        .getByTestId('airport-' + code)
        .first()
        .click()
    }
    const input = p.getByLabel('Departure date', { exact: true })
    await expect(input).toHaveAttribute('max', '2027-01-01')
    await input.fill('2027-01-02')
    await expect(button(p, 'Save')).toBeDisabled()
    await input.fill('2027-01-01')
    await expect(button(p, 'Save')).toBeDisabled()
    await p.getByRole('checkbox', { name: /already departed/i }).check()
    await button(p, 'Save').click()
    await expect(p.getByTestId('metricFlights').locator('strong')).toHaveText('1')
    await p
      .getByRole('button', { name: /Date range/ })
      .first()
      .click()
    await button(p, 'Custom dates').click()
    await p.getByLabel('From', { exact: true }).fill('2027-01-01')
    await p.getByLabel('Through', { exact: true }).fill('2027-01-01')
    await button(p, 'Apply custom range').click()
    await expect(p.getByTestId('metricFlights').locator('strong')).toHaveText('1')
    await button(p, 'Annual').click()
    await p.getByLabel('Summary year').selectOption('2027')
    await expect(p.getByTestId('metricFlights').locator('strong')).toHaveText('1')
  })
})

test('a damaged current log exposes a validated recovery download without clearing or replacing the journal', async ({
  page: p,
}) => {
  await initial(p, 'native-v1')
  await p.evaluate(async () => {
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const req = indexedDB.open('flightbook-local', 1)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('journal', 'readwrite'),
          store = tx.objectStore('journal'),
          get = store.get('state')
        get.onsuccess = () =>
          store.put(
            {
              schemaVersion: 1,
              flights: ['Damaged synthetic primary'],
              recovery: get.result.flights,
            },
            'state',
          )
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
    } finally {
      db.close()
    }
  })
  await p.reload()
  await expect(p.getByRole('heading', { name: 'Local log unavailable' })).toBeVisible()
  await button(p, 'Check for recoverable copies').click()
  await expect(p.getByText('Pre-restore recovery copy: 1 flight')).toBeVisible()
  const [download] = await Promise.all([
    p.waitForEvent('download'),
    button(p, 'Download pre-restore recovery copy backup').click(),
  ])
  const contents = JSON.parse(
    await (await import('node:fs/promises')).readFile((await download.path())!, 'utf8'),
  )
  expect(contents.flights).toHaveLength(1)
  expect(contents.flights[0].id).toBe('BEEFBABE-ABBA-4AAA-8BBB-000000000001')
  await p.reload()
  await expect(p.getByRole('heading', { name: 'Local log unavailable' })).toBeVisible()
})
