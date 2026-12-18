import { code, type Airport } from './core'
import {
  copies,
  routeCopies,
  screen,
  polarSegment,
  type Camera,
  type Size,
  type RoutePath,
  type Point,
} from './map-geometry'

let geography: Promise<Path2D> | undefined

/** The only request the map makes: one fixed, first-party static asset. No route,
 * viewport, airport, GPS location, credentials or account ID is sent to a map vendor. */
export function landGeometry(): Promise<Path2D> {
  if (!geography)
    geography = fetch('/data/world.json', { credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) throw new Error('Base map unavailable')
        const rings = (await res.json()) as [number, number][][]
        const path = new Path2D()
        for (const ring of rings) {
          if (ring.length < 3) continue
          path.moveTo(...ring[0])
          for (let i = 1; i < ring.length; i++) path.lineTo(...ring[i])
          path.closePath()
        }
        return path
      })
      .catch((e: unknown) => {
        geography = undefined
        throw e
      })
  return geography
}

export function drawable(route: RoutePath) {
  const line = new Path2D(),
    polar = new Path2D()
  let clipped = false
  const [first] = route.points
  line.moveTo(first.x, first.y)
  polar.moveTo(first.x, first.y)
  for (let i = 1; i < route.points.length; i++) {
    const p = route.points[i]
    if (polarSegment(route.points[i - 1], p)) {
      clipped = true
      polar.lineTo(p.x, p.y)
      line.moveTo(p.x, p.y)
    } else {
      line.lineTo(p.x, p.y)
      polar.moveTo(p.x, p.y)
    }
  }
  return { route, line, polar: clipped ? polar : null }
}
interface Ink {
  ocean: string
  land: string
  coast: string
  accent: string
  text: string
}
export function palette(canvas: HTMLCanvasElement): Ink {
  const css = getComputedStyle(canvas),
    read = (s: string) => css.getPropertyValue('--route-map-' + s).trim()
  return {
    ocean: read('water'),
    land: read('land'),
    coast: read('coast'),
    accent: read('accent'),
    text: read('ink'),
  }
}
type Rect = { x: number; y: number; w: number; h: number }
function overlaps(a: Rect, b: Rect) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}
export function paint(
  canvas: HTMLCanvasElement,
  s: Size,
  camera: Camera,
  world: Path2D | null,
  routes: ReturnType<typeof drawable>[],
  selected: string | null,
  interactive: boolean,
  ink: Ink,
) {
  if (s.width <= 0 || s.height <= 0) return
  // Handle DPR changes when the window moves between displays, without resetting
  // the scale on every frame. Drawing coordinates and input both use CSS pixels.
  const dpr = Math.min(window.devicePixelRatio || 1, 3),
    w = Math.round(s.width * dpr),
    h = Math.round(s.height * dpr)
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  // The bitmap integer dimensions may not divide evenly by fractional CSS widths.
  const rx = w / s.width,
    ry = h / s.height
  const pixels = () => ctx.setTransform(rx, 0, 0, ry, 0, 0),
    scale = s.width * camera.zoom
  const transform = (copy: number) => {
    const start = screen({ x: 0, y: 0 }, camera, s, copy)
    ctx.setTransform(scale * rx, 0, 0, scale * ry, start.x * rx, start.y * ry)
  }
  pixels()
  ctx.globalAlpha = 1
  ctx.fillStyle = ink.ocean
  ctx.fillRect(0, 0, s.width, s.height)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  if (world) {
    ctx.fillStyle = ink.land
    ctx.strokeStyle = ink.coast
    ctx.lineWidth = 0.6 / scale
    for (const copy of copies(0, 1, camera, s)) {
      transform(copy)
      ctx.fill(world, 'evenodd')
      ctx.stroke(world)
    }
  }
  const labels: { a: Airport; p: Point; selected: boolean }[] = []
  // Draw the selected line last so thin crossings do not obscure it.
  for (const { route, line, polar } of selected
    ? [
        ...routes.filter((p) => p.route.id !== selected),
        ...routes.filter((p) => p.route.id === selected),
      ]
    : routes) {
    const active = selected === route.id
    ctx.globalAlpha = selected === null || active ? 0.9 : 0.22
    ctx.strokeStyle = ink.accent
    ctx.lineWidth = (active ? 3 : 1.7) / scale
    for (const copy of routeCopies(route.bounds.left, route.bounds.right, camera, s)) {
      transform(copy)
      ctx.stroke(line)
      if (polar) {
        ctx.setLineDash([4 / scale, 4 / scale])
        ctx.stroke(polar)
        ctx.setLineDash([])
      }
      labels.push(
        { a: route.origin, p: screen(route.points[0], camera, s, copy), selected: active },
        {
          a: route.destination,
          p: screen(route.points[route.points.length - 1], camera, s, copy),
          selected: active,
        },
      )
    }
  }
  pixels()
  ctx.globalAlpha = 1
  ctx.font = '600 11px -apple-system, BlinkMacSystemFont, system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  const covered: Rect[] = []
  if (interactive) {
    const box = canvas.getBoundingClientRect()
    for (const el of canvas.parentElement?.querySelectorAll('.route-map__focus,.route-map__zoom') ??
      []) {
      const r = el.getBoundingClientRect()
      covered.push({
        x: r.left - box.left - 2,
        y: r.top - box.top - 2,
        w: r.width + 4,
        h: r.height + 4,
      })
    }
  }
  const used = new Set<string>(),
    occupied: Rect[] = [...covered]
  for (const { a, p } of labels.sort((a, b) => Number(b.selected) - Number(a.selected))) {
    if (p.x < 5 || p.x > s.width - 5 || p.y < 8 || p.y > s.height - 8) continue
    const key = JSON.stringify([a.id, Math.round(p.x)])
    if (used.has(key)) continue
    used.add(key)
    ctx.fillStyle = ink.land
    ctx.beginPath()
    ctx.arc(p.x, p.y, 5, 0, 2 * Math.PI)
    ctx.fill()
    ctx.fillStyle = ink.accent
    ctx.beginPath()
    ctx.arc(p.x, p.y, 3, 0, 2 * Math.PI)
    ctx.fill()
    const label = code(a),
      measured = Math.min(90, ctx.measureText(label).width),
      width = measured + 6
    // Try both sides of the marker. Do not suppress every label in the bottom
    // third of the map simply because controls occupy its two corners.
    const rect = [
      [p.x + 7, p.y - 21],
      [p.x - width - 7, p.y - 21],
      [p.x + 7, p.y + 3],
      [p.x - width - 7, p.y + 3],
    ]
      .map(([x, y]) => ({
        x: Math.min(s.width - width - 1, Math.max(1, x)),
        y: Math.min(s.height - 20, Math.max(1, y)),
        w: width,
        h: 19,
      }))
      .find((candidate) => !occupied.some((r) => overlaps(candidate, r)))
    if (!rect) continue
    occupied.push({ x: rect.x - 4, y: rect.y - 3, w: rect.w + 8, h: rect.h + 6 })
    ctx.fillStyle = ink.land
    ctx.globalAlpha = 0.92
    ctx.beginPath()
    if (typeof ctx.roundRect === 'function') ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 4)
    else ctx.rect(rect.x, rect.y, rect.w, rect.h)
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.fillStyle = ink.text
    ctx.fillText(label, rect.x + 3, rect.y + rect.h / 2 + 0.5, 90)
  }
}
