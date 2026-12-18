// Local-only geographic math. Normalized Web Mercator x can be outside [0, 1]:
// an unwrapped longitude keeps a Pacific route on the short side of the globe.
import { groups, type Airport, type Flight } from './core'

export interface Point {
  x: number
  y: number
}
export interface Size {
  width: number
  height: number
}
export interface Camera {
  center: Point
  zoom: number
}
export interface RoutePath {
  id: string
  points: Point[]
  origin: Airport
  destination: Airport
  count: number
  bounds: { left: number; right: number; top: number; bottom: number }
}

const RAD = Math.PI / 180
export const defaultCamera = (): Camera => ({ center: { x: 0.5, y: 0.45 }, zoom: 1 })
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export const wrapDelta = (deg: number) => deg - Math.floor((deg + 180) / 360) * 360

export function project(latitude: number, longitude: number): Point {
  const lat = clamp(latitude, -85.05112878, 85.05112878) * RAD
  return {
    x: (longitude + 180) / 360,
    y: clamp((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2, 0, 1),
  }
}

type Vec3 = [number, number, number]
type Location = Pick<Airport, 'latitude' | 'longitude'>
function unit(a: Location): Vec3 {
  const lat = a.latitude * RAD,
    lon = a.longitude * RAD
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]
}

export function greatCircle(
  a: Location,
  b: Location,
  startLongitude = a.longitude,
  steps = 120,
): Point[] {
  const va = unit(a),
    vb = unit(b)
  const angle = Math.acos(clamp(va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2], -1, 1))
  let perpendicular: Vec3 | undefined
  if (Math.abs(Math.PI - angle) < 1e-6) {
    // Exactly opposite airports do not determine a unique plane. Pick a stable perpendicular.
    const p: Vec3 = Math.abs(va[2]) < 0.9 ? [va[1], -va[0], 0] : [-va[2], 0, va[0]]
    const norm = Math.hypot(...p)
    perpendicular = [p[0] / norm, p[1] / norm, p[2] / norm]
  }
  const n = Math.max(2, Math.trunc(steps)),
    result: Point[] = []
  let longitude = startLongitude
  for (let i = 0; i <= n; i++) {
    const t = i / n
    let v: Vec3
    if (i === 0) v = va
    else if (i === n) v = vb
    else if (angle < 1e-7) v = va
    else {
      const u = perpendicular ? Math.cos(Math.PI * t) : Math.sin((1 - t) * angle) / Math.sin(angle)
      const w = perpendicular ? Math.sin(Math.PI * t) : Math.sin(t * angle) / Math.sin(angle)
      const v2 = perpendicular ?? vb
      v = [va[0] * u + v2[0] * w, va[1] * u + v2[1] * w, va[2] * u + v2[2] * w]
    }
    longitude += wrapDelta(Math.atan2(v[1], v[0]) / RAD - longitude)
    result.push(project(Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD, longitude))
  }
  return result
}

// Keep each connected group of airports in neighboring longitude copies. Start
// with the most connected airport, then anchor any disconnected subnet near it.
export function makePaths(flights: Flight[]): RoutePath[] {
  const routes = groups(flights)
  const neighbors = new Map<string, Airport[]>(),
    airports = new Map<string, Airport>()
  for (const {
    flights: [f],
  } of routes) {
    for (const [a, b] of [
      [f.origin, f.destination],
      [f.destination, f.origin],
    ]) {
      airports.set(a.id, a)
      const existing = neighbors.get(a.id)
      if (existing) existing.push(b)
      else neighbors.set(a.id, [b])
    }
  }
  const priority = [...airports.keys()].sort(
    (a, b) => neighbors.get(b)!.length - neighbors.get(a)!.length || (a < b ? -1 : a > b ? 1 : 0),
  )
  if (!priority.length) return []
  const anchor = airports.get(priority[0])!.longitude,
    unwrapped = new Map<string, number>()
  for (const id of priority) {
    if (unwrapped.has(id)) continue
    unwrapped.set(id, anchor + wrapDelta(airports.get(id)!.longitude - anchor))
    const queue = [id]
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i],
        here = airports.get(current)!
      for (const airport of neighbors.get(current)!) {
        if (unwrapped.has(airport.id)) continue
        unwrapped.set(
          airport.id,
          unwrapped.get(current)! + wrapDelta(airport.longitude - here.longitude),
        )
        queue.push(airport.id)
      }
    }
  }
  return routes.map(({ id, flights: [f], count }) => {
    const points = greatCircle(f.origin, f.destination, unwrapped.get(f.origin.id))
    const bounds = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
    for (const p of points) {
      bounds.left = Math.min(bounds.left, p.x)
      bounds.right = Math.max(bounds.right, p.x)
      bounds.top = Math.min(bounds.top, p.y)
      bounds.bottom = Math.max(bounds.bottom, p.y)
    }
    return { id, points, origin: f.origin, destination: f.destination, count, bounds }
  })
}

export function polarSegment(a: Point, b: Point) {
  return (a.y <= 1e-9 && b.y <= 1e-9) || (a.y >= 1 - 1e-9 && b.y >= 1 - 1e-9)
}

// A wide, short map cannot fit a polar journey at the portrait zoom floor.
const minZoom = (s: Size) =>
  0.65 * Math.min(1, (1.25 * Math.max(1, s.height)) / Math.max(1, s.width))
export function constrain(c: Camera, s: Size): Camera {
  const zoom = clamp(c.zoom, minZoom(s), 80),
    scale = Math.max(1, s.width * zoom),
    // Leave room for the map frame and controls when the route reaches a projection
    // limit. Clamping to the raw world box puts entire polar segments on a clipped edge.
    lo = (s.height / 2 - Math.min(35, s.height / 4)) / scale,
    hi = 1 - (s.height / 2 - Math.min(90, s.height / 3)) / scale
  return {
    zoom,
    center: { x: c.center.x, y: lo > hi ? 0.5 : clamp(c.center.y, lo, hi) },
  }
}

export function fit(paths: RoutePath[], s: Size, bottomInset = 90): Camera {
  if (!paths.length || s.width <= 0 || s.height <= 0) return constrain(defaultCamera(), s)
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const { bounds: b } of paths) {
    left = Math.min(left, b.left)
    right = Math.max(right, b.right)
    top = Math.min(top, b.top)
    bottom = Math.max(bottom, b.bottom)
  }
  const scale = Math.min(
    Math.max(40, s.width - 85) / Math.max(0.015, right - left),
    Math.max(50, s.height - 35 - bottomInset) / Math.max(0.015, bottom - top),
  )
  const zoom = clamp(scale / s.width, minZoom(s), 80)
  return constrain(
    {
      zoom,
      center: {
        x: (left + right) / 2,
        y: (top + bottom) / 2 + (bottomInset - 35) / (2 * s.width * zoom),
      },
    },
    s,
  )
}

export function screen(point: Point, c: Camera, s: Size, copy = 0): Point {
  const scale = s.width * c.zoom
  return {
    x: (point.x + copy - c.center.x) * scale + s.width / 2,
    y: (point.y - c.center.y) * scale + s.height / 2,
  }
}

export function zoomAt(c: Camera, factor: number, anchor: Point, s: Size): Camera {
  const zoom = clamp(c.zoom * factor, minZoom(s), 80)
  if (s.width <= 0) return c
  const shift = (1 / c.zoom - 1 / zoom) / s.width
  return constrain(
    {
      zoom,
      center: {
        x: c.center.x + (anchor.x - s.width / 2) * shift,
        y: c.center.y + (anchor.y - s.height / 2) * shift,
      },
    },
    s,
  )
}

export function pan(c: Camera, dx: number, dy: number, s: Size): Camera {
  if (s.width <= 0) return c
  const scale = s.width * c.zoom
  return constrain(
    { zoom: c.zoom, center: { x: c.center.x - dx / scale, y: c.center.y - dy / scale } },
    s,
  )
}

export function copies(left: number, right: number, c: Camera, s: Size, padding = 20): number[] {
  if (s.width <= 0) return []
  const half = (0.5 + padding / s.width) / c.zoom
  const start = Math.ceil(c.center.x - half - right),
    end = Math.floor(c.center.x + half - left)
  return Array.from({ length: Math.max(0, end - start + 1) }, (_, i) => start + i)
}

// When the viewport contains a whole world, keep the single copy of each logged
// connection closest to the camera. Several copies of the same tagged arc looked
// like separate trips on wide phones. Zoomed-in panning still wraps indefinitely.
export function routeCopies(left: number, right: number, c: Camera, s: Size, padding = 20) {
  const visible = copies(left, right, c, s, padding)
  if (c.zoom >= 1 || visible.length <= 1) return visible
  const offset = c.center.x - (left + right) / 2
  return [visible.reduce((best, n) => (Math.abs(n - offset) < Math.abs(best - offset) ? n : best))]
}

export function nearest(
  at: Point,
  paths: RoutePath[],
  c: Camera,
  s: Size,
  radius = 18,
): string | null {
  let best = radius * radius,
    id: string | null = null
  for (const route of paths) {
    for (const copy of routeCopies(route.bounds.left, route.bounds.right, c, s, radius)) {
      const points = route.points
      let a = screen(points[0], c, s, copy)
      for (let i = 1; i < points.length; i++) {
        const b = screen(points[i], c, s, copy)
        const dx = b.x - a.x,
          dy = b.y - a.y,
          x = at.x - a.x,
          y = at.y - a.y
        const t = clamp((x * dx + y * dy) / Math.max(0.0001, dx * dx + dy * dy), 0, 1)
        const d2 = (x - t * dx) ** 2 + (y - t * dy) ** 2
        if (d2 < best) {
          best = d2
          id = route.id
        }
        a = b
      }
    }
  }
  return id
}
