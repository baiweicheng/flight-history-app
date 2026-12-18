import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  csvExport,
  decodeBackup,
  encodeBackup,
  loadData,
  restorePlan,
  writeData,
} from '../src/data'
import type { Flight } from '../src/core'

const native = readFileSync(new URL('./fixtures/native-v1.json', import.meta.url), 'utf8')
const source = JSON.parse(native)
const base = source.flights[0] as Flight
const copy = (): Flight => structuredClone(base)
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()))
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Swift FlightBackup v1 and CSV', () => {
  it('imports an actual native backup without consulting a catalog or recomputing evidence', async () => {
    const b = await decodeBackup(native)
    expect(b.exportedAt).toBe(796123476.125)
    expect(b.flights).toEqual(source.flights)
    const f = b.flights[0]
    expect(f.id).toBe('BEEFBABE-ABBA-4AAA-8BBB-000000000001')
    expect(f.departure).toBe('2000-02-29')
    expect(f.destination.ident).toBe('ZZCC')
    expect(f.destination.iata).toBeUndefined()
    expect(f.notes).toContain('第二行/🙂')
    expect(f.corrections[0].value).toBe(127.5)
    expect(f.metricHistory?.[0].corrections[0].providerFlightID).toBe('SYNTHETIC/LEG42')
    expect(f.metricHistory?.[0].destination.iata).toBe('BBB')
    // Reformat whitespace without changing actual values (JSON.stringify
    // turns negative zero into positive zero, which changes Swift's digest).
    expect((await decodeBackup(native.replaceAll(',"', ',\n  "'))).flights[0].id).toBe(f.id)
  })

  it('web export reproduces the original Swift checksum, including numeric and string encodings', async () => {
    const exported = await encodeBackup([copy()])
    expect(JSON.parse(exported).checksum).toBe(source.checksum)
    expect((await decodeBackup(exported)).flights).toEqual(source.flights)
    const f = copy()
    f.id = f.id.toLowerCase()
    f.destination.iata = null
    const backup = JSON.parse(await encodeBackup([f]))
    expect(backup.checksum).toBe(source.checksum)
    expect(backup.flights[0].id).toBe(base.id)
    expect(backup.flights[0].destination.iata).toBeUndefined()
    expect(JSON.parse(await encodeBackup([])).checksum).toBe(hash('[]'))
  })

  it('honors the exact signed native byte spelling without permitting changed values', async () => {
    const raw = native.match(/"flights":(\[.*\]),"format":/s)![1]
    const alternate = raw.replace('1e-05', '0.000010')
    expect(alternate).not.toBe(raw)
    const wrapper =
      '{"format":"flightbook", "schemaVersion":1, "appVersion":"1.0","exportedAt":0,"checksum":"' +
      hash(alternate) +
      '", "flights": ' +
      alternate +
      '}'
    expect((await decodeBackup(wrapper)).flights).toEqual(source.flights)
    await expect(decodeBackup(wrapper.replace('SYNTHETIC', 'OTHER'))).rejects.toThrow(/checksum/i)
  })

  it('rejects unsupported, malformed, oversized, corrupt and semantically invalid files without touching disk', async () => {
    await writeData([copy()], undefined, [])
    for (const invalid of [
      '{bad json',
      'null',
      JSON.stringify({ ...source, format: 'x' }),
      JSON.stringify({ ...source, schemaVersion: 2 }),
      JSON.stringify({ ...source, exportedAt: 9e25 }),
      native.replace('SYNTHETIC', 'ALTERED'),
      JSON.stringify({ ...source, checksum: 'x' }),
      JSON.stringify({ ...source, flights: [{ ...copy(), departure: '2001-02-29' }] }),
      JSON.stringify({ ...source, flights: [copy(), { ...copy(), id: base.id.toLowerCase() }] }),
      ' '.repeat(32 * 1024 * 1024 + 1),
    ])
      await expect(decodeBackup(invalid)).rejects.toThrow()
    expect((await loadData()).flights).toEqual([base])
    const f = copy()
    f.origin.longitude = 181
    await expect(encodeBackup([f])).rejects.toThrow()
  })

  it('retains the original 21-column human CSV; escapes formulas, quotes and newlines, leaves signed coordinates numeric', () => {
    const csv = csvExport([copy()])
    expect(csv.split('\r\n')[0].split(',')).toHaveLength(21)
    expect(csv).toContain('"\' =Example, ""quoted""\r\n第二行/🙂"')
    expect(csv).toContain('"-73.77"')
    expect(csv).not.toContain('"\'-73.77"')
    expect(csv).toContain('"127.5","userSupplied","airborne","User","1"')
    expect(csv.endsWith('\r\n')).toBe(true)
    const f = copy()
    f.airline = '\tFake'
    f.notes = '  +123'
    expect(csvExport([f])).toContain('"\'\tFake"')
    expect(csvExport([f])).toContain('"\'  +123"')
  })
})

describe('restore planning and atomic IndexedDB storage', () => {
  it('keeps local conflicts on Merge and uses only the incoming records on Replace', () => {
    const f = copy()
    const changed = { ...copy(), id: f.id.toLowerCase(), notes: 'changed' }
    const similar = { ...copy(), id: '11111111-1111-4111-8111-111111111111' }
    const inbound = [changed, similar]
    const merge = restorePlan([f], inbound, 'merge')
    expect(merge).toMatchObject({ added: 1, unchanged: 0, conflicts: 1, possibleDuplicates: 1 })
    expect(merge.flights).toHaveLength(2)
    expect(merge.flights.find((x) => x.id === f.id)?.notes).toBe(base.notes)
    expect(restorePlan([f], inbound, 'replace').flights).toContainEqual(changed)
    expect(restorePlan([f], [{ ...f, id: f.id.toLowerCase() }], 'merge').unchanged).toBe(1)
    expect(restorePlan([f], [], 'replace').flights).toEqual([])
    expect(() => restorePlan([f], [f, { ...f, id: f.id.toLowerCase() }], 'merge')).toThrow()
  })

  it('uses durable storage across connections, retains the prior log on restore, and can roll back', async () => {
    expect(await loadData()).toEqual({ flights: [], recovery: null })
    await writeData([copy()], undefined, [])
    const old = (await loadData()).flights
    const f = { ...copy(), notes: 'new version' }
    const plan = restorePlan(old, [f], 'replace')
    await writeData(plan.flights, old, old)
    expect(await loadData()).toEqual({ flights: [f], recovery: old })
    const saved = await loadData()
    await writeData([], undefined, saved.flights)
    expect((await loadData()).recovery).toEqual(old)
    await writeData(saved.recovery!, [], [])
    expect(await loadData()).toEqual({ flights: old, recovery: [] })
  })

  it('two stale windows cannot clobber an edit or make a stale recovery snapshot', async () => {
    const a = { ...copy(), notes: 'window A' },
      b = { ...copy(), notes: 'window B' }
    const results = await Promise.allSettled([
      writeData([a], undefined, []),
      writeData([b], undefined, []),
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1)
    const saved = await loadData()
    await expect(writeData([], [], [])).rejects.toThrow(/changed in another window/i)
    expect(await loadData()).toEqual(saved)
  })

  it('quota failure aborts replacement and recovery together; nothing falsely appears saved', async () => {
    await writeData([copy()], undefined, [])
    const old = await loadData()
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })
    await expect(writeData([], old.flights, old.flights)).rejects.toThrow(/quota/i)
    put.mockRestore()
    expect(await loadData()).toEqual(old)
  })

  it('fails closed on unavailable browser storage or an invalid existing record', async () => {
    await loadData()
    const db: IDBDatabase = await new Promise((resolve, reject) => {
      const r = indexedDB.open('flightbook-local', 1)
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('journal', 'readwrite')
      tx.objectStore('journal').put({ schemaVersion: 1, flights: ['bad'], recovery: null }, 'state')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
    })
    db.close()
    await expect(loadData()).rejects.toThrow(/could not be read/i)
    await expect(writeData([], undefined, [])).rejects.toThrow(/could not be read/i)
    vi.stubGlobal('indexedDB', undefined)
    await expect(loadData()).rejects.toThrow(/unavailable/i)
  })
})
