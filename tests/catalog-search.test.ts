import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { catalogIndex, catalogMatches } from '../src/catalog-search'
import type { Airport } from '../src/core'
it('ranks real Edmonton first and never promotes source-flagged duplicates on first use; exact legacy lookup still works', () => {
  const list = catalogIndex(
    JSON.parse(
      readFileSync(new URL('../public/data/airports.json', import.meta.url), 'utf8'),
    ) as Airport[],
  )
  expect(catalogMatches(list, '')).toHaveLength(30)
  expect(catalogMatches(list, '').every((a) => !/\bduplicate\b/i.test(a.name))).toBe(true)
  expect(catalogMatches(list, 'Edmonton')[0].iata).toBe('YEG')
  expect(catalogMatches(list, 'YEG')[0].ident).toBe('CYEG')
  expect(catalogMatches(list, 'CA-1291')[0].ident).toBe('CA-1291')
  expect(catalogMatches(list, 'CYEG')[0].iata).toBe('YEG')
  expect(catalogMatches(list, 'ATL')[0].ident).toBe('KATL')
  expect(catalogMatches(list, 'a')).toHaveLength(60)
})
