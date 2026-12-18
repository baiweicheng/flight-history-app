import type { Criterion } from './drill'
import { attachSheet } from './dialog-history'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  CalendarDays,
  Plane,
  PlaneTakeoff,
  Plus,
  Route,
  X,
} from 'lucide-react'
import {
  code,
  dateText,
  distance,
  distanceText,
  durationText,
  rangeLabel,
  routeLabel,
  today,
  latestCivilDate,
  validDate,
  type Flight,
  type Range,
  type Stats,
  type Unit,
} from './core'

export function Heading({ title, sub }: { title: string; sub: string }) {
  return (
    <header className="heading">
      <p className="eyebrow">FLIGHTBOOK</p>
      <h1>{title}</h1>
      <p>{sub}</p>
    </header>
  )
}
export function Empty({
  filtered,
  add,
  reset,
}: {
  filtered: boolean
  add: () => void
  reset?: () => void
}) {
  return (
    <section className="empty">
      <div className="empty-logo">
        <PlaneTakeoff size={46} strokeWidth={1.55} />
      </div>
      <h2>{filtered ? 'No flights in this view' : 'Your story starts here'}</h2>
      <p>
        {filtered
          ? 'Try another date range or add a past flight.'
          : 'Log a journey with just two airports and a date. Your history stays on this device.'}
      </p>
      {filtered && reset && (
        <button className="text" onClick={reset}>
          Show all time
        </button>
      )}
      <button className="primary" onClick={add}>
        <Plus size={17} />
        Add a flight
      </button>
    </section>
  )
}
export function Modal({
  title,
  children,
  close,
  action,
  compact = false,
  closeLabel = 'Cancel',
}: {
  title: string
  children: ReactNode
  close: () => void
  action?: ReactNode
  compact?: boolean
  closeLabel?: string
}) {
  const ref = useRef<HTMLDialogElement>(null),
    latest = useRef(close)
  latest.current = close
  useEffect(() => {
    const el = ref.current!,
      old = document.activeElement as HTMLElement | null
    el.showModal()
    el.querySelector<HTMLElement>('[data-sheet-autofocus]')?.focus({ preventScroll: true })
    const detach = attachSheet(() => latest.current())
    return () => {
      detach()
      el.close()
      if (old?.isConnected) old.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={compact ? 'modal modal--compact' : 'modal'}
      aria-label={title}
      onKeyDown={(e) => {
        // Browser search controls and nested React dialogs otherwise disagree about
        // Escape: some clear the search, others also dismiss its parent editor.
        if (e.key !== 'Escape' || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
        e.preventDefault()
        e.stopPropagation()
        latest.current()
      }}
      onCancel={(e) => {
        e.stopPropagation()
        e.preventDefault()
        latest.current()
      }}
    >
      <div className="modalbar">
        <button className="text" onClick={close}>
          {closeLabel}
        </button>
        <h2>{title}</h2>
        <div>{action}</div>
      </div>
      <div className="modalbody">{children}</div>
    </dialog>
  )
}
export function FlightRows({
  flights,
  unit,
  open,
}: {
  flights: Flight[]
  unit: Unit
  open: (f: Flight) => void
}) {
  return (
    <div className="flight-list">
      {flights.map((f) => (
        <button key={f.id} className="flight-row" data-flight-id={f.id} onClick={() => open(f)}>
          <span className="row-icon">
            <Plane aria-hidden size={21} />
          </span>
          <span className="grow">
            <strong>{routeLabel(f)}</strong>
            <small>
              {f.origin.city || code(f.origin)} to {f.destination.city || code(f.destination)}
            </small>
          </span>
          <span className="trailing">
            <span>{distanceText(distance(f.origin, f.destination), unit)}</span>
            <small>{dateText(f.departure)}</small>
          </span>
        </button>
      ))}
    </div>
  )
}
export function Metrics({ s, unit }: { s: Stats; unit: Unit }) {
  return (
    <section aria-label="Flight metrics" className="card metrics">
      <p className="muted inline">
        <Route size={17} />
        Total route distance
      </p>
      <div className="distance" data-testid="totalDistance">
        {distanceText(s.km, unit)}
      </div>
      <div className="metric-grid">
        {[
          [String(s.flights.length), 'flights', 'metricFlights'],
          [
            durationText(s.minutes),
            s.estimatedCount === s.flights.length
              ? 'est. airborne time'
              : s.estimatedCount
                ? 'airborne time*'
                : 'airborne time',
            'metricTime',
          ],
          [String(s.airportCount), 'airports', 'metricAirports'],
        ].map(([value, label, id]) => (
          <div key={id} data-testid={id}>
            <strong>{value}</strong>
            <small>{label}</small>
          </div>
        ))}
      </div>
    </section>
  )
}
export function Highlights({
  s,
  unit,
  drill,
}: {
  s: Stats
  unit: Unit
  drill: (criterion: Criterion) => void
}) {
  return (
    <>
      <section>
        <h2>Flight highlights</h2>
        <div className="highlight-grid">
          {(
            [
              ['Shortest flight', 'shortest', s.shortest, ArrowDownRight],
              ['Longest flight', 'longest', s.longest, ArrowUpRight],
            ] as const
          ).map(([label, kind, fs, Icon]) => {
            const f = fs[0]
            return (
              f && (
                <button key={label} className="card highlight" onClick={() => drill({ kind })}>
                  <small className="inline">
                    <Icon size={15} />
                    {label}
                  </small>
                  <strong>{routeLabel(f)}</strong>
                  <span className="accent">
                    {distanceText(distance(f.origin, f.destination), unit)}
                  </span>
                  <small>
                    {fs.length > 1 ? fs.length + ' tied flights' : dateText(f.departure)}
                  </small>
                </button>
              )
            )
          })}
        </div>
      </section>
      <section>
        <h2>Most frequent routes</h2>
        <div className="rows">
          {s.frequent.map((r) => (
            <button
              key={r.id}
              className="line"
              onClick={() => drill({ kind: 'route', id: r.id, label: r.label })}
            >
              <strong>{r.label}</strong>
              <span>
                {r.count} {r.count === 1 ? 'flight' : 'flights'} <ChevronRight size={15} />
              </span>
            </button>
          ))}
        </div>
      </section>
    </>
  )
}
export function FilterButton({ range, open }: { range: Range; open: () => void }) {
  return (
    <button className="pill" aria-label={'Date range, ' + rangeLabel(range)} onClick={open}>
      <CalendarDays size={17} />
      {rangeLabel(range)}
      <ChevronDown size={15} />
    </button>
  )
}
export function RangeSheet({
  range,
  years,
  latest = latestCivilDate(),
  close,
  apply,
}: {
  range: Range
  years: number[]
  latest?: string
  close: () => void
  apply: (r: Range) => void
}) {
  const [custom, set] = useState(range.kind === 'custom'),
    [start, ss] = useState(range.kind === 'custom' ? range.start : today().slice(0, 4) + '-01-01'),
    [end, se] = useState(range.kind === 'custom' ? range.end : today())
  return (
    <Modal title="Date range" close={close}>
      <div className="stack">
        <section className="card form-rows">
          <button onClick={() => apply({ kind: 'all' })}>All time</button>
          <button onClick={() => set(!custom)}>
            Custom dates <CalendarDays size={16} />
          </button>
          {custom && (
            <>
              <label>
                From
                <input
                  type="date"
                  value={start}
                  max={latest}
                  onChange={(e) => ss(e.target.value)}
                />
              </label>
              <label>
                Through
                <input type="date" value={end} max={latest} onChange={(e) => se(e.target.value)} />
              </label>
              {start > end && (
                <p className="error">Start date must be on or before the end date.</p>
              )}
              <button
                className="text"
                disabled={!validDate(start) || !validDate(end) || start > end || end > latest}
                onClick={() => apply({ kind: 'custom', start, end })}
              >
                Apply custom range
              </button>
            </>
          )}
        </section>
        <p className="foot">
          Both dates are included. Overview, Flights and Map share this filter. Annual has its own
          year.
        </p>
        <section>
          <h3>Calendar year</h3>
          <div className="card form-rows">
            {years.map((y) => (
              <button key={y} onClick={() => apply({ kind: 'year', year: y })}>
                {y}
              </button>
            ))}
          </div>
        </section>
      </div>
    </Modal>
  )
}
export function SearchInput({
  value,
  onChange,
  placeholder,
  focusOnOpen = false,
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  focusOnOpen?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <label className="search">
      <svg
        aria-hidden
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <circle cx="10" cy="10" r="6" />
        <path d="m15 15 6 6" />
      </svg>
      <input
        type="search"
        ref={input}
        data-sheet-autofocus={focusOnOpen || undefined}
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => {
            onChange('')
            input.current?.focus()
          }}
        >
          <X size={15} />
        </button>
      )}
    </label>
  )
}
