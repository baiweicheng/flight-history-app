// This is part of the production build. Fail if the bundler forgets an asset
// that a first-time user will need after going offline. No network calls.
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
const root = new URL('../dist/', import.meta.url)
const worker = await readFile(new URL('sw.js', root), 'utf8')
const paths = new Set(
  [...worker.matchAll(/\burl:\s*["']([^"']+)["']/g)].map((m) => m[1].replace(/^\//, '')),
)
const required = new Set([
  'index.html',
  'manifest.webmanifest',
  'data/airports.json',
  'data/world.json',
  'icons/180.png',
  'icons/192.png',
  'icons/512.png',
])
async function collect(dir) {
  const files = await readdir(new URL(dir + '/', root), { withFileTypes: true })
  for (const file of files) {
    const path = join(dir, file.name).split('\\').join('/').replace(/^\.\//, '')
    if (file.isDirectory()) await collect(path)
    else if (file.isFile() && path !== 'sw.js' && !/^workbox-[^/]+\.js$/.test(path))
      required.add(path)
  }
}
await collect('.')
const missing = [...required].filter((path) => !paths.has(path))
if (missing.length) throw new Error('Offline precache is missing: ' + missing.join(', '))
console.log('Verified ' + required.size + ' distinct offline assets in the production worker.')
