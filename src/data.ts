import { APP_VERSION } from './release'
/**
 * The native app's v1 file is also the web app's portable, lossless backup.
 * Store flight snapshots as-is: coordinates, civil dates, captured measurements,
 * corrections, their provenance, and route revisions never depend on a live catalog.
 * No log data is sent to the web host.
 */
import { code, distance, duration, now, sorted, validateFlight, type Flight } from './core'

const MAX_BYTES = 32 * 1024 * 1024
const encoder = new TextEncoder()
const INVALID_BACKUP = 'This is not a valid Flightbook backup. Your flight log has not changed.'
const STATE_ERROR =
  'The saved Flightbook journal could not be read. Nothing was overwritten. Keep your backup and reopen the app.'
const STALE =
  'Your flight log changed in another window. Reload the app before saving or restoring. No changes were written.'
const DB_NAME = 'flightbook-local'
const STORE = 'journal'
const KEY = 'state'

type DataState = { flights: Flight[]; recovery: Flight[] | null }
type StoredState = DataState & { schemaVersion: 1 }

function ensureList(value: unknown): asserts value is Flight[] {
  if (!Array.isArray(value)) throw new Error(INVALID_BACKUP)
  const ids = new Set<string>()
  for (const f of value) {
    validateFlight(f)
    const id = f.id.toUpperCase() // Swift UUID comparison is case-insensitive.
    if (ids.has(id))
      throw new Error('The journal contains duplicate flight IDs. Nothing was changed.')
    ids.add(id)
  }
}

function validTimestamp(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value + 978307200 >= -62135596800 &&
    value + 978307200 <= 253402300799
  )
}

function sizeOK(s: string): void {
  if (s.length > MAX_BYTES || encoder.encode(s).byteLength > MAX_BYTES)
    throw new Error('The backup is larger than the 32 MiB limit. Your flight log has not changed.')
}

// Foundation encodes finite Double via its shortest decimal representation,
// with scientific notation below 1e-4 and at/above 1e16, dropping the .0 suffix.
function nativeNumber(n: number): string {
  if (!Number.isFinite(n)) throw new Error(INVALID_BACKUP)
  if (Object.is(n, -0)) return '-0'
  const abs = Math.abs(n)
  if ((abs > 0 && abs < 0.0001) || abs >= 1e16) {
    const [m, e] = n.toExponential().split('e')
    const exp = Number(e)
    return m + 'e' + (exp < 0 ? '-' : '+') + String(Math.abs(exp)).padStart(2, '0')
  }
  return String(n)
}

function nativeString(s: string): string {
  if (/[\uD800-\uDFFF]/u.test(s)) throw new Error(INVALID_BACKUP)
  return JSON.stringify(s).replaceAll('/', '\\/')
}

// Codable omits absent optional fields and emits upper-case UUID strings. The
// snapshot's airport id, ident, city and providerFlightID are *not* UUID fields.
function nativeJSON(value: unknown): string {
  if (value == null) return 'null'
  if (typeof value === 'number') return nativeNumber(value)
  if (typeof value === 'string') return nativeString(value)
  if (typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return '[' + value.map(nativeJSON).join(',') + ']'
  if (typeof value !== 'object') throw new Error(INVALID_BACKUP)
  const v = value as Record<string, unknown>
  const hasUUID = 'departure' in v || 'calculatedAt' in v
  return (
    '{' +
    Object.keys(v)
      .filter((k) => v[k] !== null && v[k] !== undefined)
      .sort()
      .map((k) => {
        const val = v[k]
        return (
          nativeString(k) +
          ':' +
          nativeJSON(hasUUID && k === 'id' && typeof val === 'string' ? val.toUpperCase() : val)
        )
      })
      .join(',') +
    '}'
  )
}

async function checksum(text: string): Promise<string> {
  if (!globalThis.crypto?.subtle)
    throw new Error(
      'JSON backups require a secure context. Open Flightbook over HTTPS or localhost.',
    )
  const result = await crypto.subtle.digest('SHA-256', encoder.encode(text))
  return Array.from(new Uint8Array(result), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Extract the exact top-level array written by an older/native Foundation
 * encoder, including the spelling of each UTF-8 string/number. Run only after
 * JSON.parse; skip whole strings/values and reject ambiguous duplicate keys.
 * This permits native serializer differences without ever skipping the digest.
 */
function sourceFlights(text: string): string | null {
  const ws = (c: number) => c === 32 || c === 9 || c === 10 || c === 13
  const skip = (i: number) => {
    while (ws(text.charCodeAt(i))) i++
    return i
  }
  const stringEnd = (from: number) => {
    let i = from + 1
    for (; i < text.length; i++) {
      const c = text.charCodeAt(i)
      if (c === 34) return i + 1
      if (c === 92) i++
    }
    return i
  }
  const valueEnd = (from: number): number => {
    const c = text[from]
    if (c === '"') return stringEnd(from)
    if (c !== '[' && c !== '{') {
      let i = from
      while (i < text.length && !',}]'.includes(text[i]) && !ws(text.charCodeAt(i))) i++
      return i
    }
    let depth = 1
    for (let i = from + 1; i < text.length; i++) {
      const ch = text[i]
      if (ch === '"') i = stringEnd(i) - 1
      else if (ch === '[' || ch === '{') depth++
      else if ((ch === ']' || ch === '}') && --depth === 0) return i + 1
    }
    return text.length
  }
  let i = skip(0)
  if (text[i++] !== '{') return null
  let raw: string | null = null
  for (;;) {
    i = skip(i)
    if (text[i] !== '"') break
    const keyEnd = stringEnd(i),
      key = JSON.parse(text.slice(i, keyEnd))
    i = skip(keyEnd) + 1 // validated colon
    const start = skip(i),
      end = valueEnd(start)
    if (key === 'flights') {
      if (raw !== null || text[start] !== '[') return null
      raw = text.slice(start, end)
    }
    i = skip(end)
    if (text[i++] !== ',') break
  }
  // Remove JSON whitespace only outside quoted values.
  return (
    raw?.replace(/"(?:[^"\\]|\\.)*"|[ \t\r\n]+/g, (token) => (token[0] === '"' ? token : '')) ??
    null
  )
}

export async function decodeBackup(
  text: string,
): Promise<{ flights: Flight[]; exportedAt: number }> {
  sizeOK(text)
  let b: Record<string, unknown>
  try {
    b = JSON.parse(text)
  } catch {
    throw new Error(INVALID_BACKUP)
  }
  if (!b || typeof b !== 'object' || b.format !== 'flightbook') throw new Error(INVALID_BACKUP)
  if (b.schemaVersion !== 1)
    throw new Error(
      'Unsupported Flightbook backup version. Update the app before restoring. Your flight log has not changed.',
    )
  if (
    typeof b.appVersion !== 'string' ||
    !validTimestamp(b.exportedAt) ||
    typeof b.checksum !== 'string' ||
    !/^[a-f0-9]{64}$/.test(b.checksum)
  )
    throw new Error(INVALID_BACKUP)
  ensureList(b.flights)
  const canonical = nativeJSON(b.flights)
  if ((await checksum(canonical)) !== b.checksum) {
    const raw = sourceFlights(text)
    if (raw === null || raw === canonical || (await checksum(raw)) !== b.checksum)
      throw new Error('Backup checksum mismatch. Your flight log has not changed.')
  }
  return { flights: b.flights, exportedAt: b.exportedAt }
}

export async function encodeBackup(flights: Flight[]): Promise<string> {
  ensureList(flights)
  const payload = nativeJSON(flights)
  sizeOK(payload)
  const digest = await checksum(payload)
  const at = now()
  let result = backupWrapper(payload, digest, at)
  // Close to the native limit, whole-second export time preserves a truthful
  // timestamp and uses the space guaranteed at write time.
  if (utf8Size(result) > MAX_BYTES) result = backupWrapper(payload, digest, Math.trunc(at))
  sizeOK(result)
  return result
}

function backupWrapper(payload: string, digest: string, exportedAt: number) {
  if (!validTimestamp(exportedAt)) throw new Error(INVALID_BACKUP)
  return (
    '{"appVersion":"' +
    APP_VERSION +
    '","checksum":"' +
    digest +
    '","exportedAt":' +
    nativeNumber(exportedAt) +
    ',"flights":' +
    payload +
    ',"format":"flightbook","schemaVersion":1}'
  )
}

// Keep every saved edit and merged restore exportable by either v1 app. Account
// for the UTF-8 envelope too, not just the number of JavaScript characters.
// Twelve digits cover every supported whole-second Foundation timestamp.
// For ordinary small logs, the cheap UTF-16 bound proves the limit without
// allocating a second potentially large buffer.
const utf8Size = (s: string) =>
  s.length * 3 <= MAX_BYTES ? s.length * 3 : encoder.encode(s).byteLength
function portableSize(flights: Flight[]): number {
  return utf8Size(backupWrapper(nativeJSON(flights), '0'.repeat(64), 252000000000))
}

export function equivalent(a: Flight[], b: Flight[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  // Order is presentation; changing a note/coordinate/provenance row is not.
  return nativeJSON(sorted(a)) === nativeJSON(sorted(b))
}

export function restorePlan(existing: Flight[], incoming: Flight[], mode: 'merge' | 'replace') {
  ensureList(existing)
  ensureList(incoming)
  const byId = new Map(existing.map((f) => [f.id.toUpperCase(), f]))
  const signature = (f: Flight) => JSON.stringify([f.origin.id, f.destination.id, f.departure])
  const retainedRoutes = new Set(mode === 'merge' ? existing.map(signature) : [])
  const result = [...existing]
  let added = 0,
    unchanged = 0,
    conflicts = 0,
    possibleDuplicates = 0
  for (const f of incoming) {
    const old = byId.get(f.id.toUpperCase())
    if (old) {
      if (nativeJSON(old) === nativeJSON(f)) unchanged++
      else conflicts++
    } else {
      added++
      result.push(f)
    }
    // Only compare entries that survive the selected mode. Count the second
    // and later distinct UUIDs on one directed route/date; never collapse them.
    if (mode === 'replace' || !old) {
      const key = signature(f)
      if (retainedRoutes.has(key)) possibleDuplicates++
      retainedRoutes.add(key)
    }
  }
  return {
    flights: sorted(mode === 'replace' ? incoming : result),
    added,
    unchanged,
    conflicts,
    possibleDuplicates,
  }
}

const headers = [
  'id',
  'departure_local_date',
  'origin_code',
  'origin_name',
  'origin_id',
  'origin_latitude',
  'origin_longitude',
  'destination_code',
  'destination_name',
  'destination_id',
  'destination_latitude',
  'destination_longitude',
  'airline',
  'flight_number',
  'notes',
  'route_km',
  'airborne_minutes',
  'duration_evidence',
  'duration_basis',
  'duration_model',
  'duration_version',
]
const textColumns = new Set([2, 3, 4, 7, 8, 9, 12, 13, 14, 17, 18, 19, 20])
const quote = (s: string, sanitize = false) =>
  '"' +
  (sanitize && (/^[\t\r]/.test(s) || /^[\s]*[=+@-]/u.test(s)) ? "'" : '') +
  s.replaceAll('"', '""') +
  '"'
const csvNum = (n: number) => {
  const x = nativeNumber(n)
  return /^-?\d+$/.test(x) ? x + '.0' : x
}

export function csvExport(flights: Flight[]): string {
  ensureList(flights)
  const rows = sorted(flights).map((f) => {
    const d = duration(f)
    return [
      f.id.toUpperCase(),
      f.departure,
      code(f.origin),
      f.origin.name,
      f.origin.id,
      csvNum(f.origin.latitude),
      csvNum(f.origin.longitude),
      code(f.destination),
      f.destination.name,
      f.destination.id,
      csvNum(f.destination.latitude),
      csvNum(f.destination.longitude),
      f.airline ?? '',
      f.flightNumber ?? '',
      f.notes ?? '',
      csvNum(distance(f.origin, f.destination)),
      csvNum(d.value),
      d.kind,
      d.basis,
      d.provider,
      d.version,
    ]
      .map((v, i) => quote(v, textColumns.has(i)))
      .join(',')
  })
  return [headers.map((v) => quote(v)).join(','), ...rows].join('\r\n') + '\r\n'
}

function openJournal(rescueOnly = false): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('Durable storage is unavailable in this browser. No changes were saved.'))
      return
    }
    const req = indexedDB.open(DB_NAME, 1)
    let blocked = false
    req.onblocked = () => {
      blocked = true
      reject(
        new Error(
          'Close other Flightbook windows, then reopen the app to finish updating storage.',
        ),
      )
    }
    req.onerror = () => reject(req.error || new Error(STATE_ERROR))
    req.onupgradeneeded = (e) => {
      if (rescueOnly || e.oldVersion !== 0 || blocked) {
        req.transaction?.abort()
        return
      }
      req.result
        .createObjectStore(STORE)
        .put({ schemaVersion: 1, flights: [], recovery: null } satisfies StoredState, KEY)
    }
    req.onsuccess = () => {
      const db = req.result
      if (blocked) {
        db.close()
        return
      }
      db.onversionchange = () => db.close()
      resolve(db)
    }
  })
}

function readState(value: unknown): StoredState {
  if (!value || typeof value !== 'object') throw new Error(STATE_ERROR)
  const row = value as Partial<StoredState>
  if (row.schemaVersion !== 1 || !('recovery' in row)) throw new Error(STATE_ERROR)
  try {
    ensureList(row.flights)
    if (row.recovery !== null) ensureList(row.recovery)
  } catch {
    throw new Error(STATE_ERROR)
  }
  return row as StoredState
}

// Read/check/write in one readwrite transaction. Don't await a digest or any
// other promise inside the IDB callback; Safari can close an idle transaction.
async function transact(mutator?: (current: StoredState) => StoredState): Promise<StoredState> {
  const db = await openJournal()
  try {
    return await new Promise<StoredState>((resolve, reject) => {
      const tx = db.transaction(STORE, mutator ? 'readwrite' : 'readonly')
      const store = tx.objectStore(STORE),
        read = store.get(KEY)
      let output: StoredState, failure: unknown
      tx.oncomplete = () => resolve(output)
      tx.onabort = () =>
        reject(
          failure || tx.error || new Error('Flightbook storage failed. No changes were saved.'),
        )
      read.onsuccess = () => {
        try {
          output = readState(read.result)
          if (mutator) {
            output = mutator(output)
            store.put(output, KEY)
          }
        } catch (e) {
          failure = e
          tx.abort()
        }
      }
    })
  } finally {
    db.close()
  }
}

/** Inspect each v1 snapshot independently for explicit rescue. Never creates or writes a journal. */
export async function readRescueCopies(): Promise<
  { source: 'current' | 'recovery'; flights: Flight[] }[]
> {
  const db = await openJournal(true)
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly'),
        request = tx.objectStore(STORE).get(KEY)
      const copies: { source: 'current' | 'recovery'; flights: Flight[] }[] = []
      tx.onabort = () => reject(tx.error || new Error(STATE_ERROR))
      tx.oncomplete = () => resolve(copies)
      request.onsuccess = () => {
        const row: unknown = request.result
        if (!row || typeof row !== 'object' || !('schemaVersion' in row) || row.schemaVersion !== 1)
          return
        for (const [source, key] of [
          ['current', 'flights'],
          ['recovery', 'recovery'],
        ] as const) {
          const value = (row as Record<string, unknown>)[key]
          try {
            ensureList(value)
            copies.push({ source, flights: sorted(value) })
          } catch {
            /* Never partially reconstruct a damaged snapshot. */
          }
        }
      }
    })
  } finally {
    db.close()
  }
}

export async function loadData(): Promise<DataState> {
  const s = await transact()
  return { flights: sorted(s.flights), recovery: s.recovery === null ? null : sorted(s.recovery) }
}

/** Writes and recovery snapshot either both commit or neither commits. */
export async function writeData(
  flights: Flight[],
  recovery?: Flight[],
  expected?: Flight[],
): Promise<DataState> {
  ensureList(flights)
  if (recovery !== undefined) ensureList(recovery)
  if (expected !== undefined) ensureList(expected)
  const nextBytes = portableSize(flights)
  const state = await transact((current) => {
    if (
      (expected !== undefined && !equivalent(current.flights, expected)) ||
      (recovery !== undefined && !equivalent(current.flights, recovery))
    )
      throw new Error(STALE)
    if (nextBytes > MAX_BYTES && nextBytes >= portableSize(current.flights))
      throw new Error(
        'This change would exceed the 32 MiB backup limit. Nothing was saved. Keep your separate backups or shorten large notes.',
      )
    // Restoring the same content a second time must not discard the only
    // useful pre-restore recovery copy. Allow an older oversized log to shrink.
    if (recovery !== undefined && equivalent(current.flights, flights)) return current
    return {
      schemaVersion: 1,
      flights: sorted(flights),
      recovery: recovery === undefined ? current.recovery : current.flights,
    }
  })
  return { flights: state.flights, recovery: state.recovery }
}
