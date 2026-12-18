import { expect, it } from 'vitest'
import { makePaths, fit, polarSegment, screen, routeCopies, nearest } from '../src/map-geometry'
import type { Airport, Flight } from '../src/core'
const airport = (id: string, latitude: number, longitude: number): Airport => ({
  id,
  ident: id,
  name: id,
  city: '',
  country: '',
  kind: 'large_airport',
  sourceVersion: 'fixture',
  latitude,
  longitude,
})
it('keeps the polar JFK–Singapore segment visible below the top edge; other arcs are not marked', () => {
  const jfk = airport('JFK', 40.64, -73.78),
    sin = airport('SIN', 1.36, 103.99),
    atl = airport('ATL', 33.64, -84.43)
  const path = (to: Airport) =>
    makePaths([
      {
        id: 'test',
        origin: jfk,
        destination: to,
        departure: '2020-06-01',
        createdAt: 0,
        updatedAt: 0,
        measurements: [],
        corrections: [],
      },
    ] as Flight[])[0]
  const polar = path(sin),
    s = { width: 331, height: 355 },
    c = fit([polar], s)
  const segments = polar.points.filter((p, i) => i > 0 && polarSegment(polar.points[i - 1], p))
  expect(segments.length).toBeGreaterThan(1)
  expect(Math.min(...segments.map((p) => screen(p, c, s).y))).toBeGreaterThanOrEqual(34.9)
  const wide = { width: 721, height: 230 },
    wideCamera = fit([polar], wide)
  const ys = polar.points.map((p) => screen(p, wideCamera, wide).y)
  expect(Math.min(...ys)).toBeGreaterThanOrEqual(34.9)
  expect(Math.max(...ys)).toBeLessThanOrEqual(wide.height - 89.9)
  const rendered = routeCopies(polar.bounds.left, polar.bounds.right, wideCamera, wide)
  expect(rendered).toHaveLength(1)
  const mid = polar.points[60]
  expect(nearest(screen(mid, wideCamera, wide, rendered[0]), [polar], wideCamera, wide)).toBe(
    polar.id,
  )
  expect(nearest(screen(mid, wideCamera, wide, rendered[0] + 1), [polar], wideCamera, wide)).toBe(
    null,
  )
  expect(path(atl).points.some((p, i, a) => i > 0 && polarSegment(a[i - 1], p))).toBe(false)
})
