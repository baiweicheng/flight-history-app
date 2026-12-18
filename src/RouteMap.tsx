import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Maximize2, Minus, Plus } from 'lucide-react'
import { code, type Flight } from './core'
import {
  defaultCamera,
  fit,
  makePaths,
  nearest,
  pan,
  zoomAt,
  type Camera,
  type Point,
  type Size,
} from './map-geometry'
import { drawable, landGeometry, paint, palette } from './map-paint'
import './route-map.css'

export interface RouteMapProps {
  flights: Flight[]
  selected?: string | null
  onSelect?: (id: string | null) => void
  interactive?: boolean
  height?: number
  resetKey?: string | number
}

type Gesture = {
  start: Camera
  points: Map<number, Point>
  origin: Point
  pinchSpan: number
  moved: boolean
}
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
function location(el: HTMLCanvasElement, clientX: number, clientY: number): Point {
  const r = el.getBoundingClientRect()
  return { x: clientX - r.left, y: clientY - r.top }
}
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

export default function RouteMap({
  flights,
  selected,
  onSelect,
  interactive = true,
  height = 355,
  resetKey,
}: RouteMapProps) {
  const host = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  const [world, setWorld] = useState<Path2D | null>(null),
    [failed, setFailed] = useState(false),
    [retry, setRetry] = useState(0)
  const [themeVersion, changeTheme] = useState(0)
  const [localSelected, setLocalSelected] = useState<string | null>(null)
  const [camera, setCamera] = useState(defaultCamera),
    current = useRef(camera),
    frame = useRef<number | null>(null)
  const gesture = useRef<Gesture | null>(null),
    previousFit = useRef<{
      sig: string
      width: number
      height: number
      interactive: boolean
    } | null>(null)
  // Avoid resetting a user's view when unrelated settings change, even if the
  // caller rebuilds its filtered array. IDs AND coordinate snapshots matter.
  const signature = useMemo(
    () =>
      JSON.stringify(
        flights
          .map((f) => [
            f.id,
            f.departure,
            f.origin.id,
            f.origin.latitude,
            f.origin.longitude,
            code(f.origin),
            f.destination.id,
            f.destination.latitude,
            f.destination.longitude,
            code(f.destination),
          ])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ),
    [flights],
  )
  const paths = useMemo(() => makePaths(flights), [signature])
  const shapes = useMemo(() => paths.map(drawable), [paths])
  const polar = shapes.some((shape) => !!shape.polar)
  const rawSelected = selected === undefined ? localSelected : selected
  const active = paths.find((p) => p.id === rawSelected)?.id ?? null
  const onSelectRef = useRef(onSelect)
  useLayoutEffect(() => {
    onSelectRef.current = onSelect
  }, [onSelect])

  const stop = useCallback(() => {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current)
      frame.current = null
    }
  }, [])
  const place = useCallback((c: Camera) => {
    current.current = c
    setCamera(c)
  }, [])
  const move = useCallback(
    (target: Camera, animate: boolean) => {
      stop()
      if (!animate || reducedMotion()) {
        place(target)
        return
      }
      const start = current.current
      const x = target.center.x - Math.round(target.center.x - start.center.x)
      const started = performance.now()
      const tick = (time: number) => {
        const t = Math.max(0, Math.min(1, (time - started) / 240)),
          e = t * t * (3 - 2 * t)
        place({
          center: {
            x: start.center.x + (x - start.center.x) * e,
            y: start.center.y + (target.center.y - start.center.y) * e,
          },
          zoom: start.zoom * Math.pow(target.zoom / start.zoom, e),
        })
        if (t < 1) frame.current = requestAnimationFrame(tick)
        else frame.current = null
      }
      frame.current = requestAnimationFrame(tick)
    },
    [place, stop],
  )
  useEffect(() => stop, [stop])

  useLayoutEffect(() => {
    const el = host.current
    if (!el) return
    const measure = () => {
      const { width, height } = el.getBoundingClientRect()
      // Tabs and detail/annual sheets may stay mounted while display:none. Do
      // not reset a manually positioned camera when an unchanged tab returns.
      if (width > 0 && height > 0)
        setSize((old) => (old.width === width && old.height === height ? old : { width, height }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    let live = true
    setFailed(false)
    landGeometry().then(
      (w) => {
        if (live) setWorld(w)
      },
      () => {
        if (live) setFailed(true)
      },
    )
    return () => {
      live = false
    }
  }, [retry])
  useEffect(() => {
    const scheme = window.matchMedia('(prefers-color-scheme: dark)')
    const change = () => changeTheme((v) => v + 1)
    scheme.addEventListener('change', change)
    const mo = new MutationObserver(change)
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    // A DPI-only change may not resize the CSS box.
    window.addEventListener('resize', change)
    return () => {
      scheme.removeEventListener('change', change)
      mo.disconnect()
      window.removeEventListener('resize', change)
    }
  }, [])
  useLayoutEffect(() => {
    if (!size.width) return
    const prior = previousFit.current,
      changed = !!prior && prior.sig !== signature
    previousFit.current = { sig: signature, ...size, interactive }
    gesture.current = null
    if (changed && rawSelected !== null) {
      setLocalSelected(null)
      onSelectRef.current?.(null)
    }
    const usePath = active && !changed ? paths.find((p) => p.id === active) : undefined
    const animate =
      !!prior &&
      !changed &&
      prior.width === size.width &&
      prior.height === size.height &&
      prior.interactive === interactive &&
      interactive
    move(fit(usePath ? [usePath] : paths, size, interactive ? 90 : 35), animate)
    // rawSelected only serves to clear a stale controlled value if the data changes.
  }, [size, paths, signature, active, resetKey, interactive, move])
  useLayoutEffect(() => {
    const c = canvas.current
    if (c && size.width > 0) paint(c, size, camera, world, shapes, active, interactive, palette(c))
  }, [size, camera, world, shapes, active, interactive, themeVersion])

  const select = (id: string | null) => {
    const repeated = id === active
    setLocalSelected(id)
    onSelect?.(id)
    // Even if the caller's controlled selection doesn't change, refit on
    // repeated taps (or Focus when a user panned away without a selection).
    if (repeated || id === null) {
      const route = id ? paths.find((p) => p.id === id) : undefined
      move(fit(route ? [route] : paths, size, interactive ? 90 : 35), interactive)
    }
  }
  const buttonZoom = (factor: number) =>
    move(zoomAt(current.current, factor, { x: size.width / 2, y: size.height / 2 }, size), true)
  useEffect(() => {
    const el = canvas.current
    if (!interactive || !el) return
    const wheel = (e: WheelEvent) => {
      // A normal scroll over an unfocused map still scrolls the page. A
      // trackpad pinch (ctrl-wheel), or wheel on a focused map, zooms at cursor.
      if (!e.ctrlKey && !e.metaKey && document.activeElement !== el) return
      e.preventDefault()
      stop()
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? size.height : 1)
      const c = zoomAt(
        current.current,
        Math.exp(-Math.max(-600, Math.min(600, dy)) * 0.004),
        location(el, e.clientX, e.clientY),
        size,
      )
      place(c)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [interactive, size, place, stop])
  const pointOf = (e: ReactPointerEvent<HTMLCanvasElement>) =>
    location(e.currentTarget, e.clientX, e.clientY)
  function down(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!interactive || (e.pointerType === 'mouse' && e.button !== 0) || !size.width) return
    const p = pointOf(e)
    if (!gesture.current)
      gesture.current = {
        start: current.current,
        points: new Map(),
        origin: p,
        pinchSpan: 0,
        moved: false,
      }
    const g = gesture.current
    if (g.points.size >= 2) return
    stop()
    e.currentTarget.setPointerCapture(e.pointerId)
    g.points.set(e.pointerId, p)
    if (g.points.size === 2) {
      const [a, b] = [...g.points.values()]
      g.start = current.current
      g.origin = mid(a, b)
      g.pinchSpan = Math.max(1, distance(a, b))
      g.moved = true
    }
  }
  function drag(e: ReactPointerEvent<HTMLCanvasElement>) {
    const g = gesture.current
    if (!g || !g.points.has(e.pointerId)) return
    const p = pointOf(e)
    g.points.set(e.pointerId, p)
    if (g.points.size === 2) {
      const [a, b] = [...g.points.values()],
        center = mid(a, b)
      const zoomed = zoomAt(g.start, Math.max(1, distance(a, b)) / g.pinchSpan, g.origin, size)
      place(pan(zoomed, center.x - g.origin.x, center.y - g.origin.y, size))
    } else if (g.moved || distance(p, g.origin) >= 6) {
      g.moved = true
      place(pan(g.start, p.x - g.origin.x, p.y - g.origin.y, size))
    }
  }
  function end(e: ReactPointerEvent<HTMLCanvasElement>, cancel = false) {
    const g = gesture.current
    if (!g || !g.points.has(e.pointerId)) return
    const p = pointOf(e)
    g.points.delete(e.pointerId)
    if (g.points.size) {
      // After a two-finger pinch the remaining finger may continue to pan,
      // but must never be mistaken for a route selection.
      g.origin = [...g.points.values()][0]
      g.start = current.current
      g.moved = true
    } else {
      gesture.current = null
      if (!cancel && !g.moved && distance(p, g.origin) < 6) {
        const id = nearest(p, paths, current.current, size)
        if (id) select(id)
      } else if (g.moved) {
        const c = current.current
        place({ ...c, center: { ...c.center, x: c.center.x - Math.floor(c.center.x) } })
      }
    }
  }
  const title =
    'Flight connections map, ' + paths.length + ' ' + (paths.length === 1 ? 'route.' : 'routes.')
  return (
    <>
      <div
        ref={host}
        className={'route-map' + (interactive ? ' route-map--interactive' : '')}
        style={{ height }}
        data-testid="routeMap"
      >
        <canvas
          ref={canvas}
          className="route-map__canvas"
          role="img"
          tabIndex={interactive ? 0 : undefined}
          aria-label={
            title +
            ' Zoom ' +
            Math.round(camera.zoom * 100) +
            ' percent.' +
            (interactive ? ' Explore using the route list, Focus routes and zoom buttons.' : '') +
            (polar ? ' Dashed portions extend beyond the polar map limit.' : '')
          }
          onPointerDown={down}
          onPointerMove={drag}
          onPointerUp={(e) => end(e)}
          onPointerCancel={(e) => end(e, true)}
          onLostPointerCapture={(e) => end(e, true)}
          onKeyDown={(e) => {
            if (!interactive) return
            if (e.key === '+' || e.key === '=') buttonZoom(1.5)
            else if (e.key === '-') buttonZoom(1 / 1.5)
            else if (e.key === 'Home') select(null)
            else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
              stop()
              place(
                pan(
                  current.current,
                  e.key === 'ArrowLeft' ? 45 : e.key === 'ArrowRight' ? -45 : 0,
                  e.key === 'ArrowUp' ? 45 : e.key === 'ArrowDown' ? -45 : 0,
                  size,
                ),
              )
            } else return
            e.preventDefault()
          }}
        >
          {title}
        </canvas>
        {failed && (
          <button className="route-map__retry" onClick={() => setRetry((x) => x + 1)}>
            Basemap unavailable. Retry
          </button>
        )}
        {interactive && (
          <div className="route-map__controls">
            <button
              type="button"
              className="route-map__focus"
              data-testid="focusRoutes"
              onClick={() => select(null)}
            >
              <Maximize2 size={16} aria-hidden="true" />
              Focus routes
            </button>
            <div className="route-map__zoom">
              <button
                type="button"
                aria-label="Zoom in"
                data-testid="zoomIn"
                onClick={() => buttonZoom(1.5)}
              >
                <Plus size={19} aria-hidden="true" />
              </button>
              <span aria-hidden="true" />
              <button
                type="button"
                aria-label="Zoom out"
                data-testid="zoomOut"
                onClick={() => buttonZoom(1 / 1.5)}
              >
                <Minus size={19} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>
      {polar && (
        <p className="foot route-map__polar-note">
          Dashed sections continue beyond the map’s 85° polar limit.
        </p>
      )}
    </>
  )
}
