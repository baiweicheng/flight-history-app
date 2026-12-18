import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { extname, join } from 'node:path'

// Serve two versions of the actual built app on a disposable origin. A new HTML revision
// models the result of a normal deployment. No browser data, API, or real host is used.
async function host(previous?: string) {
  const root = fileURLToPath(new URL('../../dist/', import.meta.url))
  const state = { version: 1, online: true, catalog: true }
  const mime: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.webmanifest': 'application/manifest+json',
    '.json': 'application/json',
    '.png': 'image/png',
  }
  const server = createServer(async (req, res) => {
    let path = new URL(req.url!, 'http://localhost').pathname
    if (path === '/') path = '/index.html'
    try {
      if (!state.online || (!state.catalog && path === '/data/airports.json')) {
        res.writeHead(503)
        res.end()
        return
      }
      let contents = await readFile(join(state.version === 1 && previous ? previous : root, path))
      if (!previous && state.version === 2 && path === '/index.html')
        contents = Buffer.from(
          contents
            .toString()
            .replace('<title>Flightbook</title>', '<title>Flightbook test update</title>'),
        )
      if (!previous && state.version === 2 && path === '/sw.js') {
        const text = contents
          .toString()
          .replace(/(url:"index.html",revision:")[^"]+/, '$1synthetic-update')
        if (!text.includes('synthetic-update')) throw Error('Build manifest changed')
        contents = Buffer.from(text)
      }
      res.writeHead(200, {
        'Cache-Control': 'no-cache',
        'Content-Type': mime[extname(path)] ?? 'application/octet-stream',
      })
      res.end(contents)
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Local server unavailable')
  return {
    state,
    origin: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((r) => {
        server.close(() => r())
        server.closeAllConnections()
      }),
  }
}

test('a first-session update waits for other windows and reloads only after the user applies it', async ({
  page,
  context,
}) => {
  const h = await host()
  try {
    await page.goto(h.origin)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Ready for offline')
    const other = await context.newPage()
    await other.goto(h.origin)
    await other.getByRole('button', { name: 'Add a flight', exact: true }).first().click()
    await other.getByRole('button', { name: /More details/ }).click()
    const notes = other.getByPlaceholder('Notes')
    await notes.fill('unsaved synthetic draft')
    h.state.version = 2
    await page.evaluate(async () =>
      (await navigator.serviceWorker.getRegistration())!.update().then(() => undefined),
    )
    const apply = page.getByRole('button', { name: 'Install app update' })
    await apply.click()
    await expect(page.getByRole('status')).toContainText('close other Flightbook windows')
    await expect(notes).toHaveValue('unsaved synthetic draft')
    await expect(page).toHaveTitle('Flightbook')
    await other.close()
    await apply.click()
    await expect(page).toHaveTitle('Flightbook test update')
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Ready for offline')
    await expect(apply).toHaveCount(0)
  } finally {
    await h.close()
  }
})

test('failed precache does not promise offline; after recovery a new cold window opens the catalog with the server unreachable', async ({
  page,
  context,
}) => {
  const h = await host()
  try {
    h.state.catalog = false
    await page.goto(h.origin)
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('status')).toContainText(/did not finish|failed/)
    expect(await page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(false)
    h.state.catalog = true
    await page.reload()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('status')).toContainText('Ready for offline')
    expect(await page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activated')
    h.state.online = false
    await page.close()
    const cold = await context.newPage()
    await cold.goto(h.origin)
    await cold.getByRole('button', { name: 'Add a flight', exact: true }).first().click()
    await cold.getByRole('button', { name: /^Choose from airport/i }).click()
    const search = cold.getByRole('searchbox')
    await search.fill('Edmonton')
    await expect(cold.locator('.picker-list button').first()).toHaveAttribute(
      'data-testid',
      'airport-YEG',
    )
    await search.fill('KATL')
    await cold.getByTestId('airport-ATL').click()
    await expect(cold.getByRole('button', { name: /Choose from airport, ATL/i })).toBeVisible()
  } finally {
    await h.close()
  }
})

// Optional release-to-release verification with the unmodified previous production build.
// No old artifacts or private data are embedded in the release.
if (process.env.FLIGHTBOOK_PREVIOUS_DIST) {
  test('the original installed release updates in place from its first session and preserves the log', async ({
    page,
  }) => {
    const h = await host(process.env.FLIGHTBOOK_PREVIOUS_DIST)
    const bundle = page.locator('script[type="module"][src]')
    try {
      await page.goto(h.origin)
      await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
      const before = await bundle.getAttribute('src')
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('button', { name: 'Backup & export', exact: true }).click()
      await page
        .locator('input[type=file]')
        .setInputFiles(fileURLToPath(new URL('../fixtures/native-v1.json', import.meta.url)))
      await page
        .getByRole('dialog', { name: 'Review restore' })
        .getByRole('button', { name: 'Restore', exact: true })
        .click()
      await expect(page.getByRole('status').filter({ hasText: 'Restore complete' })).toBeVisible()
      await page
        .getByRole('dialog', { name: 'Backup & export' })
        .getByRole('button', { name: 'Back', exact: true })
        .click()
      h.state.version = 2
      await page.evaluate(async () =>
        (await navigator.serviceWorker.getRegistration())!.update().then(() => undefined),
      )
      await page.getByRole('button', { name: 'Install app update' }).click()
      await expect.poll(() => bundle.getAttribute('src')).not.toEqual(before)
      await expect(page.getByTestId('metricTime').locator('strong')).toHaveText('2h 8m')
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await expect(page.getByRole('status')).toContainText('Ready for offline')
    } finally {
      await h.close()
    }
  })
}
