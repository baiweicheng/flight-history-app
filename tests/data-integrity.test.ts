import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest'
import { IDBFactory } from 'fake-indexeddb'
import { readFileSync } from 'node:fs'
import { type Flight, distance, makeFlight, stats } from '../src/core'
import { writeData, loadData, encodeBackup, decodeBackup, restorePlan } from '../src/data'
const src: Flight = JSON.parse(
  readFileSync(new URL('./fixtures/native-v1.json', import.meta.url), 'utf8'),
).flights[0]
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => vi.unstubAllGlobals())
describe('durable, backupable journal invariants', () => {
  it('preserves the last real restore recovery across a no-change merge or replace', async () => {
    const a = structuredClone(src),
      b = { ...structuredClone(src), notes: 'second version' }
    await writeData([a], undefined, [])
    await writeData([b], [a], [a])
    await writeData([b], [b], [b])
    const snapshot = await loadData()
    expect(snapshot.flights).toEqual([b])
    expect(snapshot.recovery).toEqual([a])
  })
  it('refuses a merge of two valid backups that would strand the combined log above the native backup limit', async () => {
    const a = { ...structuredClone(src), notes: 'A'.repeat(17 * 1024 * 1024) },
      b = {
        ...structuredClone(src),
        id: 'D0000000-0000-4000-8000-000000000002',
        notes: 'B'.repeat(16 * 1024 * 1024),
      }
    const importA = (await decodeBackup(await encodeBackup([a]))).flights
    const importB = (await decodeBackup(await encodeBackup([b]))).flights
    await writeData(importA, undefined, [])
    const error = await writeData([...importA, ...importB], importA, importA).then(
      () => '',
      (e) => String(e),
    )
    expect(error).toMatch(/32 MiB|backup limit/)
    expect((await loadData()).flights.map((f) => f.id)).toEqual([a.id])
  }, 20000)
  it('reselecting a changed catalog entry with the same ID cannot silently change historical distance or lose its snapshot', () => {
    const old = structuredClone(src),
      latest = {
        ...old.destination,
        latitude: 51,
        longitude: 0,
        name: 'Relocated airport',
        sourceVersion: 'latest',
      }
    const updated = makeFlight(old.origin, latest, old.departure, { notes: 'A note' }, old)
    expect(updated.destination).toEqual(old.destination)
    expect(stats([updated]).km).toBe(distance(old.origin, old.destination))
    expect(updated.measurements).toEqual(old.measurements)
    expect(updated.corrections).toEqual(old.corrections)
  })
})

describe('stable route and civil date identity', () => {
  it('never collapses two legal pairs of stable airport IDs at punctuation boundaries', () => {
    const a = {
      ...structuredClone(src),
      origin: { ...src.origin, id: 'a:b' },
      destination: { ...src.destination, id: 'c' },
    }
    const b = {
      ...structuredClone(src),
      id: 'D0000000-0000-4000-8000-000000000002',
      origin: { ...src.origin, id: 'a' },
      destination: { ...src.destination, id: 'b:c' },
    }
    expect(stats([a, b]).routes.map((r) => r.count)).toEqual([1, 1])
  })
})

import { readRescueCopies } from '../src/data'
async function rawState(value?: unknown): Promise<unknown> {
  const db: IDBDatabase = await new Promise((resolve, reject) => {
    const req = indexedDB.open('flightbook-local', 1)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('journal', value === undefined ? 'readonly' : 'readwrite'),
        store = tx.objectStore('journal')
      const req = value === undefined ? store.get('state') : store.put(value, 'state')
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
describe('independent read-only rescue', () => {
  it('can export the sound half of a damaged journal without rewriting the stored bytes', async () => {
    await loadData()
    for (const [source, damaged] of [
      ['recovery', { flights: ['damaged current row'], recovery: [src] }],
      ['current', { flights: [src], recovery: ['damaged prior row'] }],
    ] as const) {
      const stored = { schemaVersion: 1, ...damaged }
      await rawState(stored)
      await expect(loadData()).rejects.toThrow(/could not be read/i)
      const copies = await readRescueCopies()
      expect(copies.map((c) => c.source)).toEqual([source])
      expect((await decodeBackup(await encodeBackup(copies[0].flights))).flights).toEqual([src])
      expect(await rawState()).toEqual(stored)
    }
    const bad = { schemaVersion: 1, flights: ['bad'], recovery: ['bad'] }
    await rawState(bad)
    expect(await readRescueCopies()).toEqual([])
    expect(await rawState()).toEqual(bad)
  })
})

it('counts overlapping incoming route/dates in the final chosen log without coalescing different IDs', () => {
  const a = structuredClone(src),
    b = { ...structuredClone(src), id: 'D0000000-0000-4000-8000-000000000002' },
    reverse = {
      ...b,
      id: 'D0000000-0000-4000-8000-000000000003',
      origin: b.destination,
      destination: b.origin,
    }
  for (const mode of ['merge', 'replace'] as const) {
    const plan = restorePlan([], [a, b, reverse], mode)
    expect(plan.possibleDuplicates).toBe(1)
    expect(plan.flights).toHaveLength(3)
  }
  expect(restorePlan([a], [b], 'replace').possibleDuplicates).toBe(0)
  expect(restorePlan([a], [b], 'merge').possibleDuplicates).toBe(1)
})
