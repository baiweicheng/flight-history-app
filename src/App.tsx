import { APP_VERSION } from './release'
import { drillRows, type Criterion } from './drill'
import { afterSheets } from './dialog-history'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Globe2,
  Grid2X2,
  HardDrive,
  Plane,
  Plus,
  RotateCcw,
  Route as RouteIcon,
  Settings as Gear,
  Trash2,
  X,
} from 'lucide-react'
import {
  dateText,
  distance,
  distanceText,
  duration,
  durationLabel,
  durationText,
  fieldSearch,
  inRange,
  latestCivilDate,
  routeLabel,
  sorted,
  stats,
  type Flight,
  type Range,
  type Unit,
} from './core'
import { loadData, writeData } from './data'
import {
  Empty,
  FilterButton,
  FlightRows,
  Heading,
  Highlights,
  Metrics,
  Modal,
  RangeSheet,
  SearchInput,
} from './components'
import FlightForm from './FlightForm'
import Transfer from './Transfer'
import JournalRescue from './JournalRescue'
import RouteMap from './RouteMap'
import { useOffline } from './offline'

type Tab = 'Overview' | 'Flights' | 'Map' | 'Annual'
type Screen = { type: 'detail'; id: string } | { type: 'drill'; criterion: Criterion; scope: Range }
type Nav = { tab: Tab; stack: Screen[]; annualYear?: number; listLimit?: number }
const PAGE = 60
const defaultNav: Nav = { tab: 'Overview', stack: [] },
  TABS = { Overview: Grid2X2, Flights: Plane, Map: Globe2, Annual: CalendarDays }
function pendingNav(): Nav {
  const n = history.state?.flightbookNav
  if (!n || !Object.hasOwn(TABS, n.tab) || !Array.isArray(n.stack)) return defaultNav
  // An older app version kept static ID arrays. Start that tab afresh rather than
  // restoring stale detail membership over a worker update.
  if (
    n.stack.some(
      (v: Screen) =>
        !v || (v.type !== 'detail' && (v.type !== 'drill' || !v.criterion || !v.scope)),
    )
  )
    return { tab: n.tab, stack: [] }
  return n
}
const preference = (key: string, def: string) => {
  try {
    return localStorage.getItem('flightbook:' + key) ?? def
  } catch {
    return def
  }
}
type FormArgs = { existing?: Flight; returnFrom?: Flight }
function StatChart({ months }: { months: number[] }) {
  const max = Math.max(1, ...months)
  return (
    <section className="card chart-card">
      <h2>Flights by month</h2>
      <ol className="chart" aria-label="Flights by month">
        {months.map((n, i) => {
          const date = new Date(2020, i, 10)
          return (
            <li
              key={i}
              aria-label={
                date.toLocaleDateString(undefined, { month: 'long' }) +
                ': ' +
                n +
                (n === 1 ? ' flight' : ' flights')
              }
            >
              <div className="chart-track">
                <span
                  style={
                    {
                      '--chart-x': (n / max) * 100 + '%',
                      '--chart-y': (n / max) * 80 + '%',
                    } as CSSProperties
                  }
                >
                  {n > 0 && <b>{n}</b>}
                </span>
              </div>
              <small aria-hidden className="chart-narrow">
                {date.toLocaleDateString(undefined, { month: 'narrow' })}
              </small>
              <small aria-hidden className="chart-short">
                {date.toLocaleDateString(undefined, { month: 'short' })}
              </small>
              <span aria-hidden className="chart-count">
                {n}
              </span>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
export default function App() {
  const [data, setData] = useState<{ flights: Flight[]; recovery: Flight[] | null } | null>(null),
    [startup, setStartup] = useState(''),
    [attempt, retry] = useState(0),
    [message, setMessage] = useState(''),
    [nav, setNav] = useState<Nav>(pendingNav),
    navRef = useRef(nav)
  navRef.current = nav
  const [range, srange] = useState<Range>(() => history.state?.flightbookRange ?? { kind: 'all' }),
    [rangeSheet, sRangeSheet] = useState(false),
    [seenMap, markMap] = useState(nav.tab === 'Map'),
    [search, ssearch] = useState(''),
    [selected, ssel] = useState<string | null>(null),
    [mapReset, smapReset] = useState(0)
  const year = nav.annualYear ?? new Date().getFullYear()
  const restoreView = useRef<{ y: number; flight?: string } | null>(null)
  useEffect(() => {
    if (nav.tab === 'Map') markMap(true)
  }, [nav.tab])
  const ready = data !== null
  useLayoutEffect(() => {
    const view = restoreView.current
    if (!view || !ready) return
    restoreView.current = null
    window.scrollTo(0, view.y)
    const target =
      view.flight &&
      document.querySelector<HTMLElement>(`[data-flight-id="${CSS.escape(view.flight)}"]`)
    ;(target || document.getElementById('main-content'))?.focus({ preventScroll: true })
  }, [nav, ready])
  const [form, sform] = useState<FormArgs | null>(null),
    [settings, ssettings] = useState(false),
    [transfer, stransfer] = useState(false),
    [deleting, sdeleting] = useState<{ flight: Flight; baseline: Flight[] } | null>(null),
    [deleted, sdeleted] = useState<Flight | null>(null),
    [deleteBusy, sdb] = useState(false)
  const [unit, sunit] = useState<Unit>(() =>
      preference('unit', 'Miles') === 'Kilometers' ? 'Kilometers' : 'Miles',
    ),
    [theme, stheme] = useState(() => {
      const t = preference('theme', 'System')
      return ['System', 'Light', 'Dark'].includes(t) ? t : 'System'
    }),
    { offline, update } = useOffline()
  useEffect(() => {
    document.documentElement.dataset.theme = theme.toLowerCase()
    const shade = matchMedia('(prefers-color-scheme: dark)')
    const tint = () =>
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute(
          'content',
          theme === 'Dark' || (theme === 'System' && shade.matches) ? '#000000' : '#f2f2f7',
        )
    tint()
    shade.addEventListener('change', tint)
    try {
      localStorage.setItem('flightbook:theme', theme)
      localStorage.setItem('flightbook:unit', unit)
    } catch {
      /* Preferences are nonessential. */
    }
    return () => shade.removeEventListener('change', tint)
  }, [unit, theme])
  useEffect(() => {
    let live = true
    setStartup('')
    loadData()
      .then((d) => {
        if (live) setData(d)
      })
      .catch((e) => {
        if (live) setStartup(e.message || 'Unable to open your local log.')
      })
    return () => {
      live = false
    }
  }, [attempt])
  useEffect(() => {
    let live = true
    function active() {
      if (document.visibilityState === 'visible')
        loadData()
          .then((d) => {
            if (live) setData(d)
          })
          .catch(() => {})
    }
    document.addEventListener('visibilitychange', active)
    return () => {
      live = false
      document.removeEventListener('visibilitychange', active)
    }
  }, [])
  useEffect(() => {
    const scrolling = history.scrollRestoration
    history.scrollRestoration = 'manual'
    history.replaceState({ ...history.state, flightbookNav: navRef.current }, '')
    const pop = () => {
      if (document.querySelector('dialog[open]')) return
      const saved = history.state?.flightbookView
      restoreView.current = { y: Number.isFinite(saved?.y) ? saved.y : 0, flight: saved?.flight }
      setNav(pendingNav())
    }
    window.addEventListener('popstate', pop)
    return () => {
      window.removeEventListener('popstate', pop)
      history.scrollRestoration = scrolling
    }
  }, [])
  function replaceNav(n: Nav) {
    history.replaceState({ ...history.state, flightbookNav: n }, '')
    setNav(n)
  }
  function go(n: Nav, opener?: string) {
    history.replaceState(
      {
        ...history.state,
        flightbookView: { y: window.scrollY, flight: opener },
        flightbookRange: range,
      },
      '',
    )
    history.pushState({ flightbookNav: n, flightbookRange: range }, '')
    restoreView.current = { y: 0 }
    setNav(n)
  }
  const enter = (tab: Tab) => {
    if (tab !== nav.tab || nav.stack.length)
      go({ tab, stack: [], annualYear: tab === nav.tab ? nav.annualYear : undefined })
  }
  const open = (f: Flight) =>
    go({ ...nav, listLimit: undefined, stack: [...nav.stack, { type: 'detail', id: f.id }] }, f.id)
  const drill = (criterion: Criterion) =>
    go({
      ...nav,
      listLimit: undefined,
      stack: [
        ...nav.stack,
        { type: 'drill', criterion, scope: nav.tab === 'Annual' ? { kind: 'year', year } : range },
      ],
    })
  const all = useMemo(() => sorted(data?.flights ?? []), [data?.flights]),
    filtered = useMemo(() => all.filter((f) => inRange(f.departure, range)), [all, range]),
    s = useMemo(() => stats(filtered), [filtered]),
    annual = useMemo(
      () => stats(all.filter((f) => Number(f.departure.slice(0, 4)) === year)),
      [all, year],
    )
  const current = new Date().getFullYear(),
    oldest = all.reduce((y, f) => Math.min(y, Number(f.departure.slice(0, 4))), current - 10),
    latest = all[0]?.departure > latestCivilDate() ? all[0].departure : latestCivilDate(),
    newest = Math.max(current, Number(all[0]?.departure.slice(0, 4) || current)),
    years = Array.from({ length: newest - oldest + 1 }, (_, i) => newest - i)
  const searched = useMemo(
    () => (search.trim() ? filtered.filter((f) => fieldSearch(f, search)) : filtered),
    [filtered, search],
  )
  const screen = nav.stack.at(-1),
    f = screen?.type === 'detail' ? all.find((f) => f.id === screen.id) : undefined,
    group = s.routes.find((r) => r.id === selected)
  const match = useMemo(
    () => (screen?.type === 'drill' ? drillRows(all, screen.scope, screen.criterion) : null),
    [screen, all],
  )
  function showRows(flights: Flight[]) {
    const limit = nav.listLimit ?? PAGE
    return (
      <>
        <FlightRows flights={flights.slice(0, limit)} unit={unit} open={open} />
        {flights.length > limit && (
          <button
            className="card text"
            onClick={() => replaceNav({ ...nav, listLimit: limit + PAGE })}
          >
            Show more flights ({limit} of {flights.length} shown)
          </button>
        )}
      </>
    )
  }
  const reselect = (id: string | null) => {
    if (selected === id) smapReset((p) => p + 1)
    ssel(id)
  }
  async function persist(flights: Flight[], recovery?: Flight[], expected?: Flight[]) {
    if (!data) throw Error('Local log unavailable.')
    try {
      const committed = await writeData(flights, recovery, expected ?? data.flights)
      void navigator.storage?.persist?.().catch(() => {})
      setData(committed)
    } catch (e) {
      try {
        setData(await loadData())
      } catch {
        /* Keep last-known records; do not overwrite an unreadable log. */
      }
      throw e
    }
  }
  const formSnapshot = useRef<Flight[] | undefined>(undefined)
  function showForm(args: FormArgs = {}) {
    formSnapshot.current = data?.flights
    sform(args)
  }
  async function saveForm(newFlight: Flight) {
    const previous = formSnapshot.current
    if (!previous) throw Error('Reopen the form after your log has loaded.')
    const orig = form?.existing,
      expected = all.find((x) => x.id === orig?.id)
    if (orig && JSON.stringify(orig) !== JSON.stringify(expected))
      throw Error('This flight changed elsewhere. Cancel and reopen it before editing.')
    const next = sorted([...previous.filter((f) => f.id !== newFlight.id), newFlight])
    await persist(next, undefined, previous)
    formSnapshot.current = next
  }
  const chooseRange = (r: Range) => {
    srange(r)
    sRangeSheet(false)
    afterSheets(() => {
      const n = { ...navRef.current, listLimit: undefined }
      history.replaceState({ ...history.state, flightbookRange: r, flightbookNav: n }, '')
      setNav(n)
    })
    ssel(null)
    smapReset((v) => v + 1)
  }
  const filter = <FilterButton range={range} open={() => sRangeSheet(true)} />
  const showError = (e: unknown) =>
    setMessage(e instanceof Error ? e.message : 'The change could not be saved.')
  const goBack = () => {
    if (nav.stack.length) {
      history.back()
    } else enter('Overview')
  }
  function rootNav() {
    return (
      <nav className="tabbar" aria-label="Main navigation">
        {(Object.entries(TABS) as [Tab, typeof Plane][]).map(([t, Icon]) => (
          <button
            key={t}
            aria-current={t === nav.tab ? 'page' : undefined}
            onClick={() => enter(t)}
          >
            <Icon size={22} strokeWidth={t === nav.tab ? 2.2 : 1.65} />
            <span>{t}</span>
          </button>
        ))}
      </nav>
    )
  }
  if (!data)
    return (
      <main className="shell">
        <Heading title="Flightbook" sub="Your private flight log." />
        <div className="card" role={startup ? 'alert' : 'status'}>
          {startup ? (
            <>
              <h2>Local log unavailable</h2>
              <p>{startup}</p>
              <p>
                Nothing has been overwritten. Check browser storage and permissions. Don’t clear
                site data before recovering your backup.
              </p>
              <button className="primary" onClick={() => retry((a) => a + 1)}>
                Try again
              </button>
              <JournalRescue />
            </>
          ) : (
            'Opening your flight log…'
          )}
        </div>
      </main>
    )
  return (
    <>
      <div className="shell">
        <header className="toolbar" aria-label="Flightbook actions">
          {screen ? (
            <>
              <button className="text" onClick={goBack}>
                <ChevronLeft />
                Back
              </button>
              <span className="toolbar-title">
                {screen.type === 'detail' ? 'Flight details' : match?.title}
              </span>
              {f ? (
                <button className="text" onClick={() => showForm({ existing: f })}>
                  Edit
                </button>
              ) : (
                <span />
              )}
            </>
          ) : (
            <>
              <button className="icon-button" aria-label="Settings" onClick={() => ssettings(true)}>
                <Gear />
              </button>
              <button className="icon-button" aria-label="Add a flight" onClick={() => showForm()}>
                <Plus />
              </button>
            </>
          )}
        </header>
        <main id="main-content" tabIndex={-1}>
          {!screen && nav.tab === 'Overview' && (
            <div className="stack">
              <Heading title="A life in flight" sub="Every journey adds to your story." />
              {filter}
              {!filtered.length ? (
                <Empty
                  filtered={!!all.length}
                  add={() => showForm()}
                  reset={() => chooseRange({ kind: 'all' })}
                />
              ) : (
                <>
                  <Metrics s={s} unit={unit} />
                  <section>
                    <div className="section-line">
                      <h2>Recent flights</h2>
                      <button
                        className="text"
                        onClick={() => {
                          ssearch('')
                          enter('Flights')
                        }}
                      >
                        See all
                      </button>
                    </div>
                    <FlightRows flights={s.flights.slice(0, 3)} unit={unit} open={open} />
                  </section>
                  <Highlights s={s} unit={unit} drill={drill} />
                  <p className="foot">
                    Great-circle route distances. {s.estimatedCount} of {s.flights.length} flights
                    use estimated airborne time, excluding taxi and layovers.
                  </p>
                </>
              )}
            </div>
          )}
          {!screen && nav.tab === 'Flights' && (
            <div className="stack">
              <Heading title="Your flights" sub="All the places you took off for." />
              {filter}
              <SearchInput
                value={search}
                onChange={(value) => {
                  ssearch(value)
                  if (nav.listLimit) replaceNav({ ...nav, listLimit: undefined })
                }}
                placeholder="Airport, city, or flight"
              />
              <section>
                <h2 className="eyebrow">
                  {searched.length} {searched.length === 1 ? 'flight' : 'flights'}
                </h2>
                {searched.length > 0 ? (
                  showRows(searched)
                ) : search ? (
                  <div className="empty">
                    <h2>No matching flights</h2>
                    <p>Try another airport, city or flight.</p>
                  </div>
                ) : (
                  <Empty
                    filtered={!!all.length}
                    add={() => showForm()}
                    reset={() => chooseRange({ kind: 'all' })}
                  />
                )}
              </section>
              <p className="foot">Each takeoff-to-landing leg is a separate flight.</p>
            </div>
          )}
          {(seenMap || nav.tab === 'Map') && (
            <div hidden={!!screen || nav.tab !== 'Map'} className="stack">
              <Heading title="Your world" sub="One journey at a time." />
              {filter}
              {!filtered.length ? (
                <Empty
                  filtered={!!all.length}
                  add={() => showForm()}
                  reset={() => chooseRange({ kind: 'all' })}
                />
              ) : (
                <>
                  <section>
                    <div className="section-line">
                      <h2>
                        {group?.label ??
                          filtered.length +
                            (filtered.length === 1 ? ' flight · ' : ' flights · ') +
                            s.routes.length +
                            (s.routes.length === 1 ? ' route' : ' routes')}
                      </h2>
                      {group && (
                        <button
                          className="text"
                          onClick={() => drill({ kind: 'route', id: group.id, label: group.label })}
                        >
                          View flights
                        </button>
                      )}
                    </div>
                    <RouteMap
                      flights={filtered}
                      selected={selected}
                      onSelect={reselect}
                      resetKey={mapReset}
                      height={355}
                    />
                    <p className="foot">Drag to pan · Pinch or use + / − to zoom</p>
                  </section>
                  <section>
                    <h2>Your connections</h2>
                    <div className="rows">
                      {s.routes.map((r) => (
                        <div key={r.id}>
                          <button
                            className="line"
                            aria-pressed={r.id === selected}
                            onClick={() => reselect(r.id)}
                          >
                            <strong className="inline">
                              <RouteIcon size={18} />
                              {r.label}
                            </strong>
                            <span>
                              {r.count} {r.count === 1 ? 'flight' : 'flights'}
                            </span>
                          </button>
                          {selected === r.id && (
                            <button
                              className="text trailing-action"
                              onClick={() => drill({ kind: 'route', id: r.id, label: r.label })}
                            >
                              View flights <ChevronRight size={15} />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                  <p className="foot">
                    Connections follow great-circle paths, not recorded aircraft tracks. Geography:
                    Natural Earth.
                  </p>
                </>
              )}
            </div>
          )}
          {!screen && nav.tab === 'Annual' && (
            <div className="stack">
              <Heading title="Annual summary" sub="A look back, one year at a time." />
              <div className="section-line">
                <label className="pill">
                  <CalendarDays size={18} />
                  <select
                    aria-label="Summary year"
                    value={year}
                    onChange={(e) => replaceNav({ ...nav, annualYear: Number(e.target.value) })}
                  >
                    {years.map((y) => (
                      <option key={y}>{y}</option>
                    ))}
                  </select>
                </label>
                <small>{year === current ? 'Year in progress' : 'Year in review'}</small>
              </div>
              <h2>{year === current ? 'Your year, so far' : 'A year of journeys'}</h2>
              {!annual.flights.length ? (
                <section className="empty">
                  <CalendarDays size={40} />
                  <h2>A new chapter awaits</h2>
                  <p>No flights logged for {year} yet.</p>
                  <button className="primary" onClick={() => showForm()}>
                    Add a past flight
                  </button>
                </section>
              ) : (
                <>
                  <Metrics s={annual} unit={unit} />
                  <StatChart months={annual.months} />
                  <Highlights s={annual} unit={unit} drill={drill} />
                  <section>
                    <h2>{year} route map</h2>
                    <RouteMap
                      flights={annual.flights}
                      interactive={false}
                      resetKey={year}
                      height={250}
                    />
                    <p className="foot">
                      {annual.routes.length} {annual.routes.length === 1 ? 'route' : 'routes'} ·{' '}
                      {annual.airportCount} {annual.airportCount === 1 ? 'airport' : 'airports'}
                    </p>
                  </section>
                  <p className="foot">
                    {annual.estimatedCount} of {annual.flights.length} flights use estimated
                    airborne time. This summary updates as you add past flights.
                  </p>
                </>
              )}
            </div>
          )}
          {match && (
            <div className="stack">
              <h1>{match.title}</h1>
              {match.flights.length ? showRows(match.flights) : <p>No flights remain.</p>}
            </div>
          )}
          {screen?.type === 'detail' &&
            (f ? (
              <div className="stack">
                <header className="heading">
                  <p>{dateText(f.departure)}</p>
                  <h1>{routeLabel(f)}</h1>
                  <p>
                    {f.origin.name} to {f.destination.name}
                  </p>
                </header>
                <RouteMap flights={[f]} interactive={false} height={225} />
                <section>
                  <div className="card form-rows">
                    <p>
                      Route distance
                      <strong>{distanceText(distance(f.origin, f.destination), unit)}</strong>
                    </p>
                    <p>
                      {durationLabel(duration(f))}
                      <strong>
                        {duration(f).kind === 'estimated' ? '~ ' : ''}
                        {durationText(duration(f).value)}
                      </strong>
                    </p>
                    <p>
                      Departure date<strong>{dateText(f.departure)}</strong>
                    </p>
                    {f.airline && (
                      <p>
                        Airline<strong>{f.airline}</strong>
                      </p>
                    )}
                    {f.flightNumber && (
                      <p>
                        Flight<strong>{f.flightNumber}</strong>
                      </p>
                    )}
                  </div>
                  <p className="foot">
                    Great-circle airport distance. Airborne time excludes taxi and layovers. Source:{' '}
                    {duration(f).provider}, {duration(f).version}.{' '}
                    {duration(f).kind === 'estimated' ? 'This is a planning estimate. ' : ''}
                    Departure is a local calendar date.
                  </p>
                </section>
                {f.notes && (
                  <section>
                    <h2 className="eyebrow">Notes</h2>
                    <p className="card preserve">{f.notes}</p>
                  </section>
                )}
                <div className="card form-rows">
                  <button className="text" onClick={() => showForm({ returnFrom: f })}>
                    <RotateCcw size={17} />
                    Add return flight
                  </button>
                  <button
                    className="danger"
                    onClick={() => sdeleting({ flight: f, baseline: data.flights })}
                  >
                    <Trash2 size={17} />
                    Delete flight
                  </button>
                </div>
              </div>
            ) : (
              <p>Flight unavailable.</p>
            ))}
        </main>
      </div>
      {rootNav()}
      {deleted && (
        <div className="undo" role="status">
          <span>Flight deleted</span>
          <button
            className="text"
            onClick={() => {
              const gone = deleted
              if (!data.flights.some((f) => f.id === gone.id))
                void persist(sorted([...data.flights, gone]))
                  .then(() => sdeleted(null))
                  .catch(showError)
              else sdeleted(null)
            }}
          >
            Undo
          </button>
          <button className="icon-button" aria-label="Dismiss undo" onClick={() => sdeleted(null)}>
            <X size={16} />
          </button>
        </div>
      )}
      {form && (
        <FlightForm
          existing={form.existing}
          returnFrom={form.returnFrom}
          flights={all}
          save={saveForm}
          unit={unit}
          close={() => sform(null)}
        />
      )}
      {rangeSheet && (
        <RangeSheet
          range={range}
          years={years}
          latest={latest}
          apply={chooseRange}
          close={() => sRangeSheet(false)}
        />
      )}
      {settings && (
        <Modal title="Settings" close={() => ssettings(false)} closeLabel="Done">
          <div className="stack">
            <section>
              <h3>Display</h3>
              <div className="card form-rows">
                <label>
                  Distance
                  <select value={unit} onChange={(e) => sunit(e.target.value as Unit)}>
                    <option>Miles</option>
                    <option>Kilometers</option>
                  </select>
                </label>
                <label>
                  Appearance
                  <select value={theme} onChange={(e) => stheme(e.target.value)}>
                    <option>System</option>
                    <option>Light</option>
                    <option>Dark</option>
                  </select>
                </label>
              </div>
            </section>
            <section>
              <h3>Your data</h3>
              <div className="card form-rows">
                <button className="text" onClick={() => stransfer(true)}>
                  <HardDrive size={18} />
                  Backup & export
                  <ChevronRight size={16} />
                </button>
              </div>
            </section>
            <section className="about">
              <h3>About your log</h3>
              <p>Flightbook {APP_VERSION}</p>
              <p>
                Flights are stored on this device, not on the server. No account, sync, or tracking.
                Keep a JSON backup somewhere safe. Clearing website data or storage pressure can
                erase the log.
              </p>
              <p>
                Airport catalog: OurAirports, October 28, 2026. Public-domain data; airport
                information may contain errors.
              </p>
              <p>
                Hours use Flightbook’s airborne planning estimate. Wind, aircraft and historical
                schedules are not modeled.
              </p>
              <p>
                Offline map: Natural Earth, public-domain geography. Routes show connections, not
                actual tracks.
              </p>
              <p role="status">
                <b>Offline status:</b> {offline}
              </p>
              {update && (
                <button className="text" onClick={update}>
                  Install app update
                </button>
              )}
            </section>
          </div>
          {transfer && (
            <Transfer
              flights={data.flights}
              recovery={data.recovery}
              save={async (f, r) => {
                await persist(f, r, r)
                sdeleted(null)
              }}
              close={() => stransfer(false)}
            />
          )}
        </Modal>
      )}
      {deleting && (
        <Modal
          compact
          title="Delete this flight?"
          close={() => {
            if (!deleteBusy) sdeleting(null)
          }}
        >
          <p>You can undo this after returning to your log.</p>
          <button
            className="danger-button"
            disabled={deleteBusy}
            onClick={() => {
              const { flight: last, baseline } = deleting
              sdb(true)
              void persist(
                baseline.filter((f) => f.id !== last.id),
                undefined,
                baseline,
              )
                .then(() => {
                  sdeleted(last)
                  sdeleting(null)
                  afterSheets(goBack)
                })
                .catch((error) => {
                  sdeleting(null)
                  showError(error)
                })
                .finally(() => sdb(false))
            }}
          >
            Delete flight
          </button>
        </Modal>
      )}
      {message && (
        <Modal
          compact
          title="Couldn’t save your change"
          close={() => setMessage('')}
          closeLabel="OK"
        >
          <p role="alert">{message}</p>
        </Modal>
      )}
    </>
  )
}
