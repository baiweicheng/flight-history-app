import { test, expect, type Locator } from '@playwright/test'
async function visibleTextBounds(el: Locator) {
  return el.evaluate((n) => {
    const r = document.createRange()
    r.selectNodeContents(n)
    const t = r.getBoundingClientRect()
    return {
      left: t.left,
      right: t.right,
      top: t.top,
      bottom: t.bottom,
      w: innerWidth,
      h: innerHeight,
    }
  })
}
test.use({ viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, locale: 'en-US' })
test('at 200% text on a small phone, navigation labels and sheet actions remain readable and keyboard-focusable', async ({
  page: p,
}) => {
  await p.goto('/')
  await p.getByRole('button', { name: 'Settings', exact: true }).click()
  await p.getByLabel('Appearance').selectOption('Dark')
  await p.getByRole('button', { name: 'Done', exact: true }).click()
  await p.addStyleTag({ content: 'html {font-size:200% !important}' })
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'dark')
  const tabs = p.getByRole('navigation', { name: 'Main navigation' }).getByRole('button')
  await expect(tabs).toHaveCount(4)
  for (const tab of await tabs.all()) {
    const rect = await visibleTextBounds(tab.locator('span'))
    expect(rect.left).toBeGreaterThanOrEqual(-1)
    expect(rect.right).toBeLessThanOrEqual(rect.w + 1)
    const box = await tab.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    expect(box!.width).toBeGreaterThanOrEqual(44)
  }
  await p.getByRole('button', { name: 'Add a flight', exact: true }).first().click()
  const sheet = p.getByRole('dialog', { name: 'Add a flight' })
  await sheet.getByRole('button', { name: /More details/ }).click()
  await p.setViewportSize({ width: 320, height: 330 })
  await sheet.getByPlaceholder('Notes').fill('discard this synthetic draft')
  await sheet.getByPlaceholder('Notes').press('Shift+Tab')
  await expect(sheet.getByPlaceholder('Flight number')).toBeFocused()
  for (const name of ['Save', 'Cancel']) {
    const row = sheet.getByRole('button', { name, exact: true })
    const r = await visibleTextBounds(row)
    expect(r.left).toBeGreaterThanOrEqual(-1)
    expect(r.right).toBeLessThanOrEqual(r.w + 1)
    expect(r.bottom).toBeLessThanOrEqual(r.h + 1)
    expect(r.top).toBeGreaterThanOrEqual(-1)
  }
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await p
    .getByRole('dialog', { name: 'Discard unsaved changes?' })
    .getByRole('button', { name: 'Discard changes' })
    .click()
  await expect(sheet).toHaveCount(0)
})
