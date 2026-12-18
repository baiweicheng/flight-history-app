import { describe, expect, it } from 'vitest'
import {
  code,
  dateText,
  distance,
  distanceText,
  duration,
  durationLabel,
  estimatedMinutes,
  fieldSearch,
  inRange,
  likelyDuplicate,
  makeFlight,
  routeKey,
  sorted,
  stats,
  uuid,
  validDate,
  validateFlight,
  type Airport,
  type Flight,
} from '../src/core'
const apt = (ident: string, latitude: number, longitude: number): Airport => ({
  id: ident,
  ident,
  iata: ident,
  name: ident + ' Airport',
  city: ident,
  country: 'US',
  latitude,
  longitude,
  kind: 'large_airport',
  sourceVersion: 'synthetic',
})
const jfk = apt('JFK', 40.6413, -73.7781),
  lhr = apt('LHR', 51.47, -0.4543),
  nrt = apt('NRT', 35.772, 140.3929)
const fly = (a = jfk, b = lhr, date = '2026-05-13') => makeFlight(a, b, date, {})
describe('the original ledger calculations', () => {
  it('uses civil Gregorian dates, rejects normalization and never shifts a date across zones', () => {
    for (const value of [
      '2025-02-29',
      '2026-04-31',
      '2026-00-10',
      '2026-13-01',
      '2026-1-01',
      '0000-01-01',
      '2026-01-00',
    ])
      expect(validDate(value)).toBe(false)
    expect(validDate('2024-02-29')).toBe(true)
    const previous = process.env.TZ
    try {
      const s = dateText('2011-12-30')
      for (const z of [
        'America/New_York',
        'Pacific/Apia',
        'Pacific/Honolulu',
        'Pacific/Kiritimati',
      ]) {
        process.env.TZ = z
        expect(dateText('2011-12-30')).toBe(s)
      }
    } finally {
      if (previous) process.env.TZ = previous
      else delete process.env.TZ
    }
  })
  it('reproduces native distances, including the dateline and antipodal points', () => {
    expect(Math.abs(distance(jfk, lhr) - 5540)).toBeLessThan(12)
    expect(Math.abs(distance(jfk, nrt) - 10830)).toBeLessThan(30)
    expect(distance(jfk, lhr)).toBeCloseTo(distance(lhr, jfk), 7)
    expect(distance(jfk, jfk)).toBe(0)
    expect(distance(apt('A', 0, 179), apt('B', 0, -179))).toBeCloseTo(222.39, 1)
    expect(distance(apt('A', 0, 0), apt('B', 0, 180))).toBeCloseTo(Math.PI * 6371.0088, 5)
    expect(distanceText(1609.344, 'Miles')).toMatch(/1.000 mi/)
  })
  it('aggregates full precision, two-way routes and all ties', () => {
    const a = fly(),
      b = fly(lhr, jfk),
      c = fly(nrt, jfk),
      s = stats([a, b, c])
    expect(s.airportCount).toBe(3)
    expect(s.shortest).toHaveLength(2)
    expect(s.longest).toEqual([c])
    expect(s.routes).toHaveLength(2)
    expect(s.frequent[0].count).toBe(2)
    expect(s.months[4]).toBe(3)
    expect(stats([a]).longest).toEqual(stats([a]).shortest)
    expect(stats([]).minutes).toBe(0)
    expect(
      stats([a, fly(jfk, apt('NEAR', lhr.latitude + 0.00001, lhr.longitude))]).shortest,
    ).toHaveLength(1)
    expect(s.km).toBeCloseTo(distance(jfk, lhr) * 2 + distance(nrt, jfk), 7)
  })
  it('groups routes direction-independently but warns about only same-direction/date duplicate records', () => {
    const a = fly(),
      b = fly(),
      rev = fly(lhr, jfk)
    expect(routeKey(a)).toBe(routeKey(rev))
    expect(likelyDuplicate(a, b)).toBe(true)
    expect(likelyDuplicate(a, rev) || likelyDuplicate(a, a)).toBe(false)
    expect(inRange(a.departure, { kind: 'custom', start: a.departure, end: a.departure })).toBe(
      true,
    )
    expect(inRange(a.departure, { kind: 'year', year: 2025 })).toBe(false)
    expect(inRange(a.departure, { kind: 'all' })).toBe(true)
  })
  it('labels estimates and chooses only comparable airborne measurements/corrections', () => {
    const bounds = [0, 50, 200, 500, 1000, 5500, 11000, 20000].map(estimatedMinutes)
    expect(bounds).toEqual([...bounds].sort((a, b) => a - b))
    expect(bounds[0]).toBe(15)
    const f = fly(),
      m = duration(f)
    expect(m.kind).toBe('estimated')
    expect(estimatedMinutes(1000)).toBe(90)
    f.corrections = [
      { ...m, id: uuid(), basis: 'gateToGate', value: 625 },
      { ...m, id: uuid(), kind: 'observed', value: 492 },
    ]
    expect(duration(f).value).toBe(492)
    expect(durationLabel(duration(f))).toBe('Observed airborne time')
    expect(stats([f]).estimatedCount).toBe(0)
    f.corrections.pop()
    expect(duration(f)).toEqual(m)
  })
  it('preserves original identity/facts and archives measurements when route changes', () => {
    const old = fly(),
      m = duration(old)
    old.corrections = [{ ...m, id: uuid(), kind: 'userSupplied', value: 123 }]
    const same = makeFlight(jfk, lhr, '2026-02-02', { notes: '  héllo  ' }, old)
    expect(same.id).toBe(old.id)
    expect(same.createdAt).toBe(old.createdAt)
    expect(same.corrections).toEqual(old.corrections)
    expect(same.notes).toBe('héllo')
    expect(fieldSearch(same, 'HELLO LHR')).toBe(true)
    const changed = makeFlight(jfk, nrt, same.departure, {}, same)
    expect(changed.metricHistory?.[0].corrections).toEqual(same.corrections)
    expect(changed.metricHistory?.[0].destination).toEqual(lhr)
    expect(changed.corrections).toEqual([])
    expect(duration(changed).kind).toBe('estimated')
    expect(old.metricHistory).toBeUndefined()
    expect(changed.id).toBe(old.id)
  })
  it('has deterministic tie order and airport code fallback; rejects impossible enum values and units', () => {
    const a = fly(),
      b = fly()
    expect(sorted([a, b]).map((f) => f.id)).toEqual([a.id, b.id].sort())
    expect(code({ ...jfk, iata: null, ident: 'KJFK' })).toBe('KJFK')
    for (const patch of [
      { kind: ['observed'] },
      { basis: ['airborne'] },
      { kind: 'unknown' },
      { basis: 'aircraftTrack' },
      { value: Infinity },
    ]) {
      const x: Flight = structuredClone(a)
      Object.assign(x.measurements[1], patch)
      expect(() => validateFlight(x)).toThrow()
    }
  })
})
