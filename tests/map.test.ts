import { describe, expect, it } from 'vitest'
import { type Airport, type Flight, inRange, routeKey } from '../src/core'
import {
  constrain,
  copies,
  defaultCamera,
  fit,
  greatCircle,
  makePaths,
  nearest,
  pan,
  project,
  screen,
  zoomAt,
} from '../src/map-geometry'
import { readFileSync } from 'node:fs'

const airport = (id: string, latitude: number, longitude: number): Airport => ({
  id,
  ident: id,
  name: id,
  city: '',
  country: '',
  latitude,
  longitude,
  kind: 'large_airport',
  sourceVersion: 'fixture',
})
const jfk = airport('JFK', 40.6413, -73.7781),
  nrt = airport('NRT', 35.772, 140.3929),
  lhr = airport('LHR', 51.47, -0.4543)
const s = { width: 350, height: 355 }
function flight(
  id: string,
  origin: Airport,
  destination: Airport,
  departure = '2026-01-01',
): Flight {
  return {
    id,
    origin,
    destination,
    departure,
    createdAt: 0,
    updatedAt: 0,
    measurements: [],
    corrections: [],
  }
}

describe('offline route map', () => {
  it('bundles the real navigable world rings, without a tile service', () => {
    const rings = JSON.parse(
      readFileSync(new URL('../public/data/world.json', import.meta.url), 'utf8'),
    ) as number[][][]
    expect(rings.length).toBeGreaterThan(100)
    expect(
      rings.every(
        (ring) =>
          ring.length >= 3 &&
          ring.every(
            (p) => p.length === 2 && p.every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
          ),
      ),
    ).toBe(true)
  })

  it('unifies reverse journeys, honors the caller’s filtered departure dates, and handles an empty subset', () => {
    const f = [flight('1', nrt, jfk), flight('2', jfk, nrt, '2024-04-01'), flight('3', jfk, lhr)]
    const all = makePaths(f),
      subset = makePaths(f.filter((t) => inRange(t.departure, { kind: 'year', year: 2026 })))
    expect(all.map((t) => [t.id, t.count])).toEqual([
      [routeKey(f[0]), 2],
      [routeKey(f[2]), 1],
    ])
    expect(subset.map((t) => t.count)).toEqual([1, 1])
    expect(makePaths([])).toEqual([])
    expect(Number.isFinite(fit([], s).zoom)).toBe(true)
  })

  it('draws short Pacific arcs, with continuous points, and fits Atlantic and Pacific routes at phone width', () => {
    const paths = makePaths([flight('1', nrt, jfk), flight('2', jfk, lhr)])
    const pacific = paths.find((p) => p.origin === nrt)!
    expect(Math.abs(pacific.points[0].x - pacific.points.at(-1)!.x)).toBeLessThan(0.5)
    for (const route of paths) {
      const c = fit([route], s)
      const pts = route.points
      expect(pts).toHaveLength(121)
      for (let i = 0; i < pts.length; i++) {
        expect(Number.isFinite(pts[i].x) && Number.isFinite(pts[i].y)).toBe(true)
        if (i) expect(Math.abs(pts[i - 1].x - pts[i].x)).toBeLessThan(0.1)
        const point = screen(pts[i], c, s)
        expect(point.x).toBeGreaterThanOrEqual(35)
        expect(point.x).toBeLessThanOrEqual(315)
        expect(point.y).toBeGreaterThanOrEqual(20)
        expect(point.y).toBeLessThanOrEqual(310)
      }
      const shared = route.origin.id === 'JFK' ? pts[0] : pts.at(-1)!
      expect(shared.x).toBeCloseTo(project(jfk.latitude, jfk.longitude).x)
    }
  })

  it('fits disconnected routes on neighboring world copies', () => {
    const p1 = flight('1', airport('A', 10, 175), airport('B', 15, 178))
    const p2 = flight('2', airport('C', 20, -179), airport('D', 15, -175))
    const p = makePaths([p1, p2]),
      all = p.flatMap((p) => p.points.map((p) => p.x))
    expect(Math.max(...all) - Math.min(...all)).toBeLessThan(0.04)
    expect(fit(p, s).zoom).toBeGreaterThan(8)
  })

  it('keeps polar, antipodal and coincident coordinates finite, including exact equivalent endpoints', () => {
    for (const [a, b] of [
      [airport('A', 0, 0), airport('B', 0, 180)],
      [airport('A', 89, 0), airport('B', 89, 180)],
      [airport('A', 89.99999, 0), airport('B', -89.99999, 180)],
      [airport('A', 0, 0), airport('B', 0, 0)],
    ]) {
      const pts = greatCircle(a, b),
        last = pts.at(-1)!,
        target = project(b.latitude, b.longitude)
      expect(pts).toHaveLength(121)
      expect(pts.every((p) => Number.isFinite(p.x) && p.y >= 0 && p.y <= 1)).toBe(true)
      expect(last.y).toBeCloseTo(target.y)
      expect(last.x - target.x).toBeCloseTo(Math.round(last.x - target.x))
    }
  })

  it('keeps the pinch focal point fixed, translates drags, clamps vertical bounds, and repeats longitude indefinitely', () => {
    const size = { width: 390, height: 350 },
      c = defaultCamera(),
      p = { x: 0.7, y: 0.4 },
      anchor = screen(p, c, size)
    const zoomed = zoomAt(c, 2, anchor, size),
      after = screen(p, zoomed, size)
    expect(after.x).toBeCloseTo(anchor.x)
    expect(after.y).toBeCloseTo(anchor.y)
    expect(zoomAt(c, 1e5, anchor, size).zoom).toBe(80)
    expect(zoomAt(c, 1e-5, anchor, size).zoom).toBe(0.65)
    const shifted = screen(p, pan(zoomed, 18, -11, size), size)
    expect(shifted.x - after.x).toBeCloseTo(18)
    expect(shifted.y - after.y).toBeCloseTo(-11)
    expect(constrain({ center: { x: 1000, y: -100 }, zoom: 0.65 }, s).center).toEqual({
      x: 1000,
      y: 0.5,
    })
    expect(screen(p, c, size, 1).x - anchor.x).toBeCloseTo(size.width)
  })

  it('hits a route across world copies, not a false long line through the Atlantic', () => {
    const paths = makePaths([flight('1', nrt, jfk)]),
      route = paths[0],
      mid = route.points[60]
    const c = { zoom: 3, center: { x: mid.x + 30, y: mid.y } },
      hit = screen(mid, c, s, 30)
    expect(copies(route.bounds.left, route.bounds.right, c, s)).toContain(30)
    expect(nearest(hit, paths, c, s)).toBe(route.id)
    expect(nearest({ x: hit.x, y: hit.y + 70 }, paths, c, s)).toBe(null)
  })
})
