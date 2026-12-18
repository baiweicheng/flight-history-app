import { expect, test } from '@playwright/test'
test.use({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true })
test('polar connections are explained; map controls remain tappable on short portrait and landscape screens', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('button', { name: 'Add a flight', exact: true }).first().click()
  for (const [field, code] of [
    ['from', 'JFK'],
    ['to', 'SIN'],
  ]) {
    await page
      .getByRole('button', { name: new RegExp('^Choose ' + field + ' airport', 'i') })
      .click()
    await page.getByRole('searchbox').fill(code)
    await page
      .getByTestId('airport-' + code)
      .first()
      .click()
  }
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const tab = page.getByRole('navigation').getByRole('button', { name: 'Map', exact: true })
  await tab.click()
  const map = page.getByTestId('routeMap'),
    focus = map.getByRole('button', { name: 'Focus routes' })
  await expect(map.getByRole('img')).toHaveAccessibleName(/Dashed portions/)
  await expect(page.getByText(/Dashed sections continue beyond/)).toBeVisible()
  for (const [width, height] of [
    [390, 664],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height })
    await map.scrollIntoViewIfNeeded()
    for (const button of [
      focus,
      map.getByRole('button', { name: 'Zoom in' }),
      map.getByRole('button', { name: 'Zoom out' }),
    ]) {
      await expect
        .poll(() =>
          button.evaluate((el) => {
            const r = el.getBoundingClientRect()
            return (
              document
                .elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
                ?.closest('button') === el
            )
          }),
        )
        .toBe(true)
      await button.tap()
      await expect(tab).toHaveAttribute('aria-current', 'page')
    }
    await focus.tap()
    if (process.env.FLIGHTBOOK_UAT_SCREENSHOTS)
      await page.screenshot({ path: info.outputPath(`polar-${width}x${height}.png`) })
  }
})
