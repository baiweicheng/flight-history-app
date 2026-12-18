/** Release regressions verified at the production entry point with a synthetic native backup. */
import { expect, test, type Page, type Locator } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const button = (p: Page | Locator, name: string | RegExp) =>
  p.getByRole('button', { name, exact: typeof name === 'string' })
const dialog = (p: Page, name: string) => p.getByRole('dialog', { name, exact: true })
const nav = (p: Page, name: string) =>
  button(p.getByRole('navigation', { name: 'Main navigation' }), name).click()

async function restoreFixture(p: Page, name = 'native-v1') {
  await button(p, 'Settings').click()
  await button(p, 'Backup & export').click()
  await p
    .locator('input[type=file]')
    .setInputFiles(fileURLToPath(new URL('../fixtures/' + name + '.json', import.meta.url)))
  await button(dialog(p, 'Review restore'), 'Restore').click()
  await expect(dialog(p, 'Backup & export').getByRole('status')).toContainText('Restore complete')
  await button(dialog(p, 'Backup & export'), 'Back').click()
  await button(dialog(p, 'Settings'), 'Done').click()
  await expect(p.locator('dialog[open]')).toHaveCount(0)
}
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  locale: 'en-US',
  timezoneId: 'America/New_York',
})

test('first use and an empty date filter are different; a lone route is singular', async ({
  page: p,
}) => {
  await p.goto('/')
  for (const target of ['Flights', 'Map']) {
    await nav(p, target)
    await expect(p.getByRole('banner', { name: 'Flightbook actions' })).toBeVisible()
    if (target === 'Flights')
      await expect(p.getByRole('heading', { level: 2, name: '0 flights' })).toBeVisible()
    await expect(p.getByRole('heading', { name: 'Your story starts here' })).toBeVisible()
    await expect(button(p, 'Show all time')).toHaveCount(0)
  }
  await restoreFixture(p)
  await expect(p.getByRole('heading', { name: '1 flight · 1 route' })).toBeVisible()
  await button(p, /^Date range/).click()
  await button(dialog(p, 'Date range'), String(new Date().getFullYear())).click()
  await expect(p.getByRole('heading', { name: 'No flights in this view' })).toBeVisible()
  await button(p, 'Show all time').click()
  await expect(p.getByRole('heading', { name: '1 flight · 1 route' })).toBeVisible()
})

test('editing preserves displayed evidence until a route changes; Escape exits only the active picker', async ({
  page: p,
}) => {
  await p.goto('/')
  await restoreFixture(p)
  await nav(p, 'Flights')
  await p.locator('.flight-row').click()
  await expect(p.getByText('Your airborne time')).toContainText('2h 8m')
  await button(p, 'Edit').click()
  const editor = dialog(p, 'Edit flight')
  await expect(editor.getByText('Your airborne time')).toContainText('2h 8m')
  await editor.getByPlaceholder('Notes').fill('synthetic revised notes, not committed')
  await button(editor, /^Choose from airport/).click()
  const picker = dialog(p, 'From airport'),
    query = picker.getByRole('searchbox')
  await expect(query).toBeFocused()
  await query.fill('zzzz-not-an-airport')
  await expect(picker.getByText('No airports found. Try a code or city.')).toBeVisible()
  await button(picker, 'Clear search').click()
  await expect(query).toBeFocused()
  await query.fill('ATL')
  await expect(picker.getByTestId('airport-ATL').first()).toBeVisible()
  await query.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(editor).toBeVisible()
  await expect(editor.getByPlaceholder('Notes')).toHaveValue(
    'synthetic revised notes, not committed',
  )
  await expect(dialog(p, 'Discard unsaved changes?')).toHaveCount(0)
  await expect(button(editor, /^Choose from airport/)).toBeFocused()
  await button(editor, /Swap airports/).click()
  await expect(editor.getByText('Estimated airborne time')).toContainText('17h 40m')
  await button(editor, /Swap airports/).click()
  await expect(editor.getByText('Your airborne time')).toContainText('2h 8m')
  await button(editor, 'Cancel').click()
  const discard = dialog(p, 'Discard unsaved changes?')
  await expect(discard).toBeVisible()
  const box = await discard.boundingBox()
  expect(box!.height).toBeLessThan(844 * 0.7)
  await button(discard, 'Keep editing').click()
  await button(editor, 'Save').click()
  await expect(editor).toHaveCount(0)
  await expect(p.getByText('Your airborne time')).toContainText('2h 8m')
})

test('large text reflows routes, detail actions, date entry and monthly counts without splitting words', async ({
  page: p,
}) => {
  await p.setViewportSize({ width: 320, height: 568 })
  await p.goto('/')
  await restoreFixture(p, 'uat-four')
  await p.addStyleTag({ content: 'html { font-size: 200% !important }' })
  await nav(p, 'Flights')
  const row = p.locator('.flight-row').first()
  await row.scrollIntoViewIfNeeded()
  const route = row.locator('.grow strong')
  const glyphs = await route.evaluate((el) => {
    const text = el.firstChild!,
      range = document.createRange()
    return [0, 1, 2].map((index) => {
      range.setStart(text, index)
      range.setEnd(text, index + 1)
      return Math.round(range.getBoundingClientRect().y)
    })
  })
  expect(new Set(glyphs).size).toBe(1)
  expect((await row.boundingBox())!.height).toBeLessThan(330)
  await row.click()
  for (const name of ['Back', 'Edit']) {
    const el = button(p, name)
    await expect(el).toBeVisible()
    const dim = await el.evaluate((n) => {
      const text = Array.from(n.childNodes).find((c) => c.nodeType === Node.TEXT_NODE)!,
        range = document.createRange()
      range.selectNodeContents(text)
      return { lines: range.getClientRects().length, width: n.getBoundingClientRect().width }
    })
    expect(dim.lines).toBe(1)
    expect(dim.width).toBeGreaterThanOrEqual(44)
  }
  await button(p, 'Edit').click()
  const date = dialog(p, 'Edit flight').getByLabel('Departure date')
  await date.scrollIntoViewIfNeeded()
  const field = await date.evaluate((el) => ({ visible: el.clientWidth, total: el.scrollWidth }))
  expect(field.total).toBeLessThanOrEqual(field.visible + 3)
  await button(dialog(p, 'Edit flight'), 'Cancel').click()
  await nav(p, 'Annual')
  await p.getByLabel('Summary year').selectOption('2024')
  const months = p.getByRole('list', { name: 'Flights by month' })
  const items = months.getByRole('listitem')
  await expect(items).toHaveCount(12)
  await expect(items.first()).toHaveAccessibleName('January: 1 flight')
  await expect(items.nth(1)).toHaveAccessibleName('February: 0 flights')
  const january = items.first().getByText('Jan', { exact: true }),
    february = items.nth(1).getByText('Feb', { exact: true })
  await expect(january).toBeVisible()
  const a = await january.boundingBox(),
    b = await february.boundingBox()
  expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y + 1)
  await expect(items.first().locator('.chart-count')).toHaveText('1')
})

test('See all clears an old keyword search but keeps the shared date filter', async ({
  page: p,
}) => {
  await p.goto('/')
  await restoreFixture(p, 'uat-four')
  await button(p, /^Date range/).click()
  await button(dialog(p, 'Date range'), '2024').click()
  await nav(p, 'Flights')
  const query = p.getByRole('searchbox')
  await query.fill('UA1002')
  await expect(p.locator('.flight-row')).toHaveCount(1)
  await nav(p, 'Map')
  await nav(p, 'Flights')
  await expect(query).toHaveValue('UA1002')
  await nav(p, 'Overview')
  await expect(p.getByTestId('metricFlights').locator('strong')).toHaveText('2')
  await button(p, 'See all').click()
  await expect(query).toHaveValue('')
  await expect(p.locator('.flight-row')).toHaveCount(2)
})
