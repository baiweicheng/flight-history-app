import { useEffect, useRef, useState } from 'react'
import { ArrowDownUp, CheckCircle2, ChevronRight } from 'lucide-react'
import {
  capturedAirport,
  code,
  distance,
  distanceText,
  duration,
  durationLabel,
  durationText,
  estimatedMinutes,
  latestCivilDate,
  makeFlight,
  today,
  validDate,
  type Airport,
  type Flight,
  type Unit,
} from './core'
import { Modal, SearchInput } from './components'
let catalogWorker: Worker | null = null,
  request = 0
function pickerWorker() {
  return (catalogWorker ??= new Worker(new URL('./catalog.worker.ts', import.meta.url), {
    type: 'module',
  }))
}
function AirportPicker({
  field,
  choose,
  close,
}: {
  field: string
  choose: (a: Airport) => void
  close: () => void
}) {
  const [q, sq] = useState(''),
    [results, sr] = useState<Airport[]>([]),
    [error, se] = useState(''),
    [loading, sl] = useState(true),
    [retry, sRetry] = useState(0)
  useEffect(() => {
    const id = ++request,
      worker = pickerWorker()
    sl(true)
    se('')
    const receive = (e: MessageEvent<{ id: number; results?: Airport[]; error?: string }>) => {
      if (id !== e.data.id) return
      sl(false)
      se(e.data.error ?? '')
      sr(e.data.results ?? [])
    }
    const fail = () => {
      sl(false)
      se('The catalog could not start. Reopen the app online and try again.')
      catalogWorker = null
    }
    worker.addEventListener('message', receive)
    worker.addEventListener('error', fail)
    const timer = setTimeout(() => worker.postMessage({ id, query: q }), q ? 65 : 0)
    return () => {
      clearTimeout(timer)
      worker.removeEventListener('message', receive)
      worker.removeEventListener('error', fail)
    }
  }, [q, retry])
  return (
    <Modal title={field + ' airport'} close={close}>
      <div className="stack">
        <SearchInput
          value={q}
          onChange={sq}
          placeholder="Search airports by code, city, or name"
          focusOnOpen
        />
        {loading ? (
          <p role="status">Searching airports…</p>
        ) : error ? (
          <p role="alert" className="error">
            {error} <button onClick={() => sRetry((x) => x + 1)}>Retry</button>
          </p>
        ) : (
          <>
            <div className="card picker-list">
              {results.map((a) => (
                <button key={a.id} data-testid={'airport-' + code(a)} onClick={() => choose(a)}>
                  <strong>{code(a)}</strong>
                  <span>
                    {a.name}
                    <small>
                      {a.city || a.ident}, {a.country}
                      {a.kind === 'closed' ? ' · Closed / historical' : ''}
                    </small>
                  </span>
                </button>
              ))}
            </div>
            {results.length === 0 && (
              <p className="empty">No airports found. Try a code or city.</p>
            )}
            {results.length === 60 && (
              <p className="foot">
                Showing 60 matches. Add a city or airport name to narrow your search.
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
export default function FlightForm({
  existing,
  returnFrom,
  unit,
  flights,
  save,
  close,
}: {
  existing?: Flight
  returnFrom?: Flight
  unit: Unit
  flights: Flight[]
  save: (f: Flight) => Promise<void>
  close: () => void
}) {
  const init = () => ({
    a: existing?.origin ?? returnFrom?.destination ?? null,
    b: existing?.destination ?? returnFrom?.origin ?? null,
    date: existing?.departure ?? today(),
    airline: existing?.airline ?? '',
    flightNumber: existing?.flightNumber ?? '',
    notes: existing?.notes ?? '',
  })
  const [form, sf] = useState(init),
    initial = useRef(form),
    [pick, sp] = useState<'From' | 'To' | null>(null),
    [discard, sd] = useState(false),
    [busy, sb] = useState(false),
    [error, se] = useState(''),
    [notice, sn] = useState(''),
    [confirmedOriginDay, confirmOriginDay] = useState(false),
    [more, sm] = useState(!!(existing?.airline || existing?.flightNumber || existing?.notes))
  const change = (next: Partial<typeof form>) => {
    sf({ ...form, ...next })
    if (next.date !== undefined || next.a !== undefined) confirmOriginDay(false)
    sn('')
  }
  const { a, b, date } = form
  const maximumDay = latestCivilDate()
  const aheadOfDevice = validDate(date) && date > today() && date <= maximumDay
  const valid = !!(
    a &&
    b &&
    a.id !== b.id &&
    validDate(date) &&
    date <= maximumDay &&
    (!aheadOfDevice ||
      confirmedOriginDay ||
      (existing?.departure === date && existing.origin.id === a.id))
  )
  // Editing notes or the local date doesn't replace the saved route's evidence.
  const savedTime =
    existing && a?.id === existing.origin.id && b?.id === existing.destination.id
      ? duration(existing)
      : null
  const dirty = JSON.stringify(initial.current) !== JSON.stringify(form)
  const cancel = () => {
    if (!busy) {
      if (dirty) sd(true)
      else close()
    }
  }
  useEffect(() => {
    if (!dirty) return
    const protect = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', protect)
    return () => window.removeEventListener('beforeunload', protect)
  }, [dirty])
  async function commit(another = false) {
    if (!valid || !a || !b || busy) return
    se('')
    sb(true)
    try {
      await save(makeFlight(a, b, date, form, existing))
      if (another) {
        const next = { a: null, b: null, date, airline: '', flightNumber: '', notes: '' }
        sf(next)
        confirmOriginDay(false)
        initial.current = next
        sm(false)
        sn('Flight saved. Ready for the next one.')
      } else close()
    } catch (e) {
      se(e instanceof Error ? e.message : 'Flight could not be saved. Your draft is still here.')
    } finally {
      sb(false)
    }
  }
  return (
    <Modal
      title={existing ? 'Edit flight' : returnFrom ? 'Add return flight' : 'Add a flight'}
      close={cancel}
      action={
        <button className="text strong" disabled={!valid || busy} onClick={() => void commit()}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      }
    >
      <div className="stack">
        <section>
          <h3>Route</h3>
          <div className="card form-rows">
            {(['From', 'To'] as const).map((what, i) => {
              const airport = i ? b : a
              return (
                <button
                  key={what}
                  className="airport-btn"
                  aria-label={
                    'Choose ' +
                    what.toLowerCase() +
                    ' airport' +
                    (airport ? ', ' + code(airport) : '')
                  }
                  onClick={() => sp(what)}
                >
                  <span>
                    <small>{what}</small>
                    <strong>{airport ? code(airport) : 'Choose airport'}</strong>
                    <small>
                      {airport
                        ? airport.city + ' · ' + airport.name
                        : 'Search by code, city, or airport'}
                    </small>
                  </span>
                  <ChevronRight size={17} />
                </button>
              )
            })}
            <button className="text" onClick={() => change({ a: b, b: a })}>
              <ArrowDownUp size={16} /> Swap airports
            </button>
          </div>
          {a && b && a.id === b.id && (
            <p className="error">Choose different departure and arrival airports.</p>
          )}
        </section>
        <section>
          <div className="card form-rows">
            <label>
              Departure date
              <input
                type="date"
                aria-label="Departure date"
                value={date}
                max={maximumDay}
                required
                onChange={(e) => change({ date: e.target.value })}
              />
            </label>
          </div>
          <p className="foot">Use the local calendar date where the flight departed.</p>
          {aheadOfDevice && !(existing?.departure === date && existing.origin.id === a?.id) && (
            <label className="card origin-date-confirmation">
              <input
                type="checkbox"
                checked={confirmedOriginDay}
                onChange={(e) => confirmOriginDay(e.target.checked)}
              />
              <span>
                This date is ahead of my device. I confirm the flight has already departed on this
                local date at the origin.
              </span>
            </label>
          )}
          {validDate(date) && date > maximumDay && (
            <p className="error">That departure date is still in the future everywhere.</p>
          )}
        </section>
        {valid && a && b && (
          <section>
            <div className="card form-rows">
              <p>
                Route distance<strong>{distanceText(distance(a, b), unit)}</strong>
              </p>
              <p>
                {savedTime ? durationLabel(savedTime) : 'Estimated airborne time'}
                <strong>
                  {!savedTime || savedTime.kind === 'estimated' ? '~ ' : ''}
                  {durationText(savedTime?.value ?? estimatedMinutes(distance(a, b)))}
                </strong>
              </p>
            </div>
            <p className="foot">
              {savedTime
                ? 'Saved airborne time from ' + savedTime.provider + ' (' + savedTime.version + ').'
                : 'A distance-based planning estimate, excluding taxi and layovers.'}
            </p>
          </section>
        )}
        <section className="card form-rows">
          <button aria-expanded={more} onClick={() => sm(!more)}>
            More details (optional)
            <ChevronRight size={16} className={more ? 'rotated' : ''} />
          </button>
          {more && (
            <>
              <label>
                Airline
                <input
                  placeholder="Airline"
                  value={form.airline}
                  onChange={(e) => change({ airline: e.target.value })}
                />
              </label>
              <label>
                Flight number
                <input
                  placeholder="Flight number"
                  autoCapitalize="characters"
                  value={form.flightNumber}
                  onChange={(e) => change({ flightNumber: e.target.value })}
                />
              </label>
              <label className="block">
                Notes
                <textarea
                  placeholder="Notes"
                  rows={3}
                  value={form.notes}
                  onChange={(e) => change({ notes: e.target.value })}
                />
              </label>
            </>
          )}
        </section>
        {a &&
          b &&
          flights.some(
            (f) =>
              f.id !== existing?.id &&
              f.departure === date &&
              f.origin.id === a.id &&
              f.destination.id === b.id,
          ) && (
            <p className="warning">
              A flight on this route and date is already logged. You can still save another leg.
            </p>
          )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="accent inline" role="status">
            <CheckCircle2 size={18} />
            {notice}
          </p>
        )}
        {!existing && (
          <button className="card text" disabled={!valid || busy} onClick={() => void commit(true)}>
            Save and add another
          </button>
        )}
      </div>
      {pick && (
        <AirportPicker
          field={pick}
          close={() => sp(null)}
          choose={(airport) => {
            change(
              pick === 'From'
                ? { a: capturedAirport(airport, existing?.origin) }
                : { b: capturedAirport(airport, existing?.destination) },
            )
            sp(null)
          }}
        />
      )}
      {discard && (
        <Modal
          compact
          title="Discard unsaved changes?"
          close={() => sd(false)}
          closeLabel="Keep editing"
        >
          <p>Your edits to this flight haven’t been saved.</p>
          <button className="danger-button" onClick={close}>
            Discard changes
          </button>
        </Modal>
      )}
    </Modal>
  )
}
