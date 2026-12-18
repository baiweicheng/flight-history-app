// Flightbook's wire types match the Swift v1 schema. Dates other than departure
// are seconds from Foundation's 2001-01-01 reference date, not Unix milliseconds.
export type Airport = {
  id: string
  ident: string
  iata?: string | null
  name: string
  city: string
  country: string
  latitude: number
  longitude: number
  kind: string
  sourceVersion: string
}
export type Kind = 'estimated' | 'calculated' | 'scheduled' | 'observed' | 'userSupplied'
export type Measurement = {
  id: string
  value: number
  unit: 'km' | 'minutes'
  basis: 'airborne' | 'gateToGate' | 'airportToAirport' | 'aircraftTrack'
  kind: Kind
  provider: string
  version: string
  calculatedAt: number
  providerFlightID?: string | null
}
export type MetricRevision = {
  origin: Airport
  destination: Airport
  archivedAt: number
  measurements: Measurement[]
  corrections: Measurement[]
}
export type Flight = {
  id: string
  origin: Airport
  destination: Airport
  departure: string
  airline?: string | null
  flightNumber?: string | null
  notes?: string | null
  createdAt: number
  updatedAt: number
  measurements: Measurement[]
  corrections: Measurement[]
  metricHistory?: MetricRevision[] | null
}
export type Unit = 'Miles' | 'Kilometers'
export const now = () => Date.now() / 1000 - 978307200
export const uuid = () => crypto.randomUUID().toUpperCase()
export const code = (a: Airport) => a.iata || a.ident
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const airportText = (a: Airport) =>
  fold([code(a), a.ident, a.city, a.name, a.country].join(' '))
export function today(date = new Date()) {
  return [
    String(date.getFullYear()).padStart(4, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-')
}
// The log stores the *departure* civil date, not an instant. An already-arrived
// trans-Pacific flight may have departed on a later calendar day than this
// device. UTC+14 is the latest civil date that can have begun anywhere.
export const latestCivilDate = (date = new Date()) =>
  new Date(date.getTime() + 14 * 60 * 60 * 1000).toISOString().slice(0, 10)
export function validDate(s: unknown): s is string {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s) || s.slice(0, 4) === '0000')
    return false
  const d = new Date(s + 'T12:00:00Z')
  return !isNaN(+d) && d.toISOString().slice(0, 10) === s
}
const civilDateFormatter = new Intl.DateTimeFormat(undefined, {
  calendar: 'gregory',
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
const distanceFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
export function dateText(s: string) {
  return civilDateFormatter.format(new Date(s + 'T12:00:00Z'))
}
export function distance(a: Airport, b: Airport) {
  const r = Math.PI / 180,
    h =
      Math.sin(((b.latitude - a.latitude) * r) / 2) ** 2 +
      Math.cos(a.latitude * r) *
        Math.cos(b.latitude * r) *
        Math.sin(((b.longitude - a.longitude) * r) / 2) ** 2
  return (
    12742.0176 * Math.atan2(Math.sqrt(Math.min(1, Math.max(0, h))), Math.sqrt(Math.max(0, 1 - h)))
  )
}
export const estimatedMinutes = (km: number) =>
  Math.max(
    15,
    5 *
      Math.round(
        ((Math.max(0, km) / (450 + 350 * Math.min(1, Math.max(0, km) / 1000))) * 60 + 15) / 5,
      ),
  )
export function measurements(a: Airport, b: Airport, t: number): Measurement[] {
  const km = distance(a, b)
  return [
    {
      id: uuid(),
      value: km,
      unit: 'km',
      basis: 'airportToAirport',
      kind: 'calculated',
      provider: 'Great-circle / mean Earth radius',
      version: 'haversine-1',
      calculatedAt: t,
    },
    {
      id: uuid(),
      value: estimatedMinutes(km),
      unit: 'minutes',
      basis: 'airborne',
      kind: 'estimated',
      provider: 'Flightbook airborne heuristic',
      version: 'airborne-heuristic-1',
      calculatedAt: t,
    },
  ]
}
export function duration(f: Flight): Measurement {
  const match = (m: Measurement) => m.unit === 'minutes' && m.basis === 'airborne'
  return (
    f.corrections.findLast(match) ??
    f.measurements.findLast(match) ?? {
      id: f.id,
      value: estimatedMinutes(distance(f.origin, f.destination)),
      unit: 'minutes',
      basis: 'airborne',
      kind: 'estimated',
      provider: 'Flightbook airborne heuristic',
      version: 'airborne-heuristic-1',
      calculatedAt: f.updatedAt,
    }
  )
}
export function durationLabel(m: Measurement) {
  return (
    {
      estimated: 'Estimated',
      calculated: 'Calculated',
      scheduled: 'Scheduled',
      observed: 'Observed',
      userSupplied: 'Your',
    }[m.kind] + ' airborne time'
  )
}
export function durationText(n: number) {
  const v = Math.round(n)
  return Math.floor(v / 60) + 'h' + (v % 60 ? ' ' + (v % 60) + 'm' : '')
}
export function distanceText(km: number, unit: Unit) {
  return (
    distanceFormatter.format(unit === 'Miles' ? km / 1.609344 : km) +
    (unit === 'Miles' ? ' mi' : ' km')
  )
}
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
export const sorted = (f: Flight[]) =>
  [...f].sort(
    (a, b) => cmp(b.departure, a.departure) || cmp(a.id.toUpperCase(), b.id.toUpperCase()),
  )
export const routeKey = (f: Flight) => JSON.stringify([f.origin.id, f.destination.id].sort())
export const routeLabel = (f: Flight) => code(f.origin) + ' → ' + code(f.destination)
export const likelyDuplicate = (a: Flight, b: Flight) =>
  a.id.toLowerCase() !== b.id.toLowerCase() &&
  a.departure === b.departure &&
  a.origin.id === b.origin.id &&
  a.destination.id === b.destination.id
export type Group = { id: string; label: string; flights: Flight[]; count: number }
export function groups(fs: Flight[]): Group[] {
  const m = new Map<string, Flight[]>()
  for (const f of sorted(fs)) {
    const key = routeKey(f)
    if (!m.has(key)) m.set(key, [])
    m.get(key)!.push(f)
  }
  return [...m]
    .map(([id, flights]) => ({
      id,
      flights,
      label: [code(flights[0].origin), code(flights[0].destination)].sort().join(' ↔ '),
      count: flights.length,
    }))
    .sort((a, b) => b.count - a.count || cmp(a.label, b.label) || cmp(a.id, b.id))
}
export function stats(fs: Flight[]) {
  const flights = sorted(fs),
    routes = groups(flights),
    distinct = new Set<string>(),
    months = Array<number>(12).fill(0),
    lengths = flights.map((f) => distance(f.origin, f.destination))
  let minutes = 0,
    estimatedCount = 0,
    km = 0,
    min = Infinity,
    max = -Infinity
  flights.forEach((f, i) => {
    km += lengths[i]
    min = Math.min(min, lengths[i])
    max = Math.max(max, lengths[i])
    const m = duration(f)
    minutes += m.value
    if (m.kind === 'estimated') estimatedCount++
    distinct.add(f.origin.id)
    distinct.add(f.destination.id)
    months[Number(f.departure.slice(5, 7)) - 1]++
  })
  return {
    flights,
    routes,
    months,
    km,
    minutes,
    estimatedCount,
    airportCount: distinct.size,
    shortest: flights.filter((_, i) => Math.abs(lengths[i] - min) < 0.000001),
    longest: flights.filter((_, i) => Math.abs(lengths[i] - max) < 0.000001),
    frequent: routes.filter((r) => r.count === routes[0]?.count),
  }
}
export type Stats = ReturnType<typeof stats>
export type Range =
  | { kind: 'all' }
  | { kind: 'year'; year: number }
  | { kind: 'custom'; start: string; end: string }
export const inRange = (s: string, r: Range) =>
  r.kind === 'all' ||
  (r.kind === 'year' ? Number(s.slice(0, 4)) === r.year : s >= r.start && s <= r.end)
export const rangeLabel = (r: Range) =>
  r.kind === 'all'
    ? 'All time'
    : r.kind === 'year'
      ? String(r.year)
      : dateText(r.start) + ' – ' + dateText(r.end)
export const fieldSearch = (f: Flight, q: string) => {
  const s = [
    airportText(f.origin),
    airportText(f.destination),
    fold([f.airline, f.flightNumber, f.notes].join(' ')),
  ].join(' ')
  return fold(q)
    .trim()
    .split(/\s+/)
    .every((t) => s.includes(t))
}
/** Reselecting the same stable ID is not an instruction to rewrite the recorded airport. */
export const capturedAirport = (selected: Airport, original?: Airport) =>
  selected.id === original?.id ? original : selected
export function makeFlight(
  a: Airport,
  b: Airport,
  departure: string,
  fields: { airline?: string; flightNumber?: string; notes?: string },
  original?: Flight,
): Flight {
  a = capturedAirport(a, original?.origin)
  b = capturedAirport(b, original?.destination)
  const t = now()
  const changed = original && (a.id !== original.origin.id || b.id !== original.destination.id)
  const f: Flight = original
    ? { ...original }
    : {
        id: uuid(),
        createdAt: t,
        updatedAt: t,
        origin: a,
        destination: b,
        departure,
        measurements: measurements(a, b, t),
        corrections: [],
      }
  if (changed) {
    f.metricHistory = [
      ...(f.metricHistory ?? []),
      {
        origin: f.origin,
        destination: f.destination,
        archivedAt: t,
        measurements: f.measurements,
        corrections: f.corrections,
      },
    ]
    f.measurements = measurements(a, b, t)
    f.corrections = []
  }
  Object.assign(f, { origin: a, destination: b, departure, updatedAt: t })
  for (const k of ['airline', 'flightNumber', 'notes'] as const) {
    const v = fields[k]?.trim()
    if (v) f[k] = v
    else delete f[k]
  }
  validateFlight(f)
  return f
}
const rec = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x)
const str = (x: unknown): x is string => typeof x === 'string'
const nn = (x: unknown): x is string => str(x) && x.length > 0
const opt = (x: unknown) => x == null || str(x)
const n = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const id = (x: unknown) => str(x) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(x)
const timestamp = (x: unknown) =>
  n(x) && x + 978307200 >= -62135596800 && x + 978307200 <= 253402300799
const airport = (x: unknown) =>
  rec(x) &&
  nn(x.id) &&
  nn(x.ident) &&
  nn(x.name) &&
  str(x.city) &&
  str(x.country) &&
  str(x.kind) &&
  str(x.sourceVersion) &&
  opt(x.iata) &&
  n(x.latitude) &&
  Math.abs(x.latitude) <= 90 &&
  n(x.longitude) &&
  Math.abs(x.longitude) <= 180
const metric = (m: unknown) =>
  rec(m) &&
  id(m.id) &&
  n(m.value) &&
  m.value >= 0 &&
  nn(m.provider) &&
  nn(m.version) &&
  timestamp(m.calculatedAt) &&
  opt(m.providerFlightID) &&
  str(m.kind) &&
  str(m.basis) &&
  ['estimated', 'calculated', 'scheduled', 'observed', 'userSupplied'].includes(String(m.kind)) &&
  (m.unit === 'minutes'
    ? m.value <= 10080 && ['airborne', 'gateToGate'].includes(String(m.basis))
    : m.unit === 'km' &&
      m.value <= 100000000 &&
      ['airportToAirport', 'aircraftTrack'].includes(String(m.basis)))
const metricArrays = (r: Record<string, unknown>) =>
  Array.isArray(r.measurements) &&
  Array.isArray(r.corrections) &&
  [...r.measurements, ...r.corrections].every(metric)
export function validateFlight(f: unknown): asserts f is Flight {
  if (
    !rec(f) ||
    !id(f.id) ||
    !airport(f.origin) ||
    !airport(f.destination) ||
    (f.origin as Airport).id === (f.destination as Airport).id ||
    !validDate(f.departure) ||
    !timestamp(f.createdAt) ||
    !timestamp(f.updatedAt) ||
    !metricArrays(f) ||
    ![f.airline, f.flightNumber, f.notes].every(opt) ||
    (f.metricHistory != null &&
      (!Array.isArray(f.metricHistory) ||
        !f.metricHistory.every(
          (r) =>
            rec(r) &&
            airport(r.origin) &&
            airport(r.destination) &&
            timestamp(r.archivedAt) &&
            metricArrays(r),
        )))
  )
    throw new Error('Invalid flight, date, airport or measurement. Your log has not changed.')
  const ids = (f.measurements as Measurement[])
    .concat(f.corrections as Measurement[])
    .map((m) => m.id.toLowerCase())
  if (new Set(ids).size !== ids.length)
    throw new Error('Repeated measurement ID. Your log has not changed.')
}
