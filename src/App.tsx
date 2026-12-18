import { afterSheets } from './dialog-history'
import { useEffect, useMemo, useRef, useState } from 'react'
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
import RouteMap from './RouteMap'
import { useOffline } from './offline'

type Tab = 'Overview' | 'Flights' | 'Map' | 'Annual'
type Screen = { type: 'detail'; id: string } | { type: 'drill'; title: string; ids: string[] }
type Nav = { tab: Tab; stack: Screen[] }
const defaultNav: Nav = { tab: 'Overview', stack: [] },
  TABS = { Overview: Grid2X2, Flights: Plane, Map: Globe2, Annual: CalendarDays }
function pendingNav(): Nav {
  const n = history.state?.flightbookNav
  return n && n.tab in TABS && Array.isArray(n.stack) ? n : defaultNav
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
    <section className="card">
      <h2>Flights by month</h2>
      <ol className="chart" aria-label="Flights by month">
        {months.map((n, i) => {
          const date = new Date(2020, i, 10)
          return (
            <li
              key={i}
              aria-label={
                date.toLocaleDateString(undefined, { month: 'long' }) + ': ' + n + ' flights'
              }
            >
              <div className="chart-track">
                <span style={{ height: (n / max) * 80 + '%' }}>{n > 0 && <b>{n}</b>}</span>
              </div>
              <small aria-hidden>{date.toLocaleDateString(undefined, { month: 'narrow' })}</small>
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
  const [range, srange] = useState<Range>({ kind: 'all' }),
    [rangeSheet, sRangeSheet] = useState(false),
    [year, syear] = useState(new Date().getFullYear()),
    [search, ssearch] = useState(''),
    [selected, ssel] = useState<string | null>(null),
    [mapReset, smapReset] = useState(0)
  const [form, sform] = useState<FormArgs | null>(null),
    [settings, ssettings] = useState(false),
    [transfer, stransfer] = useState(false),
    [deleting, sdeleting] = useState<Flight | null>(null),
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
    history.replaceState({ ...history.state, flightbookNav: navRef.current }, '')
    const pop = () => {
      if (document.querySelector('dialog[open]')) return
      const n = pendingNav()
      if (n.tab === 'Annual' && navRef.current.tab !== 'Annual') syear(new Date().getFullYear())
      setNav(n)
      window.scrollTo(0, 0)
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  }, [])
  function go(n: Nav) {
    if (n.tab === 'Annual' && nav.tab !== 'Annual') syear(new Date().getFullYear())
    history.pushState({ flightbookNav: n }, '')
    setNav(n)
    window.scrollTo(0, 0)
  }
  const enter = (tab: Tab) => {
    if (tab !== nav.tab || nav.stack.length) go({ tab, stack: [] })
  }
  const open = (f: Flight) => go({ ...nav, stack: [...nav.stack, { type: 'detail', id: f.id }] })
  const drill = (title: string, fs: Flight[]) =>
    go({ ...nav, stack: [...nav.stack, { type: 'drill', title, ids: fs.map((f) => f.id) }] })
  const all = useMemo(() => sorted(data?.flights ?? []), [data?.flights]),
    filtered = useMemo(() => all.filter((f) => inRange(f.departure, range)), [all, range]),
    s = useMemo(() => stats(filtered), [filtered]),
    annual = useMemo(
      () => stats(all.filter((f) => Number(f.departure.slice(0, 4)) === year)),
      [all, year],
    )
  const current = new Date().getFullYear(),
    oldest = all.reduce((y, f) => Math.min(y, Number(f.departure.slice(0, 4))), current - 10),
    years = Array.from({ length: current - oldest + 1 }, (_, i) => current - i)
  const searched = useMemo(() => filtered.filter((f) => fieldSearch(f, search)), [filtered, search])
  const screen = nav.stack.at(-1),
    f = screen?.type === 'detail' ? all.find((f) => f.id === screen.id) : undefined,
    group = s.routes.find((r) => r.id === selected)
  const reselect = (id: string | null) => {
    if (selected === id) smapReset((p) => p + 1)
    ssel(id)
  }
  async function persist(flights: Flight[], recovery?: Flight[], expected?: Flight[]) {
    if (!data) throw Error('Local log unavailable.')
    try {
      await writeData(flights, recovery, expected ?? data.flights)
      void navigator.storage?.persist?.().catch(() => {})
      setData({ flights, recovery: recovery ?? data.recovery })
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
        <div className="toolbar">
          {screen ? (
            <>
              <button className="text" onClick={goBack}>
                <ChevronLeft />
                Back
              </button>
              <span className="toolbar-title">
                {screen.type === 'detail' ? 'Flight details' : screen.title}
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
        </div>
        <main id="main-content">
          {!screen && nav.tab === 'Overview' && (
            <div className="stack">
              <Heading title="A life in flight" sub="Every journey adds to your story." />
              {filter}
              {!filtered.length ? (
                <Empty filtered={!!all.length} add={() => showForm()} />
              ) : (
                <>
                  <Metrics s={s} unit={unit} />
                  <section>
                    <div className="section-line">
                      <h2>Recent flights</h2>
                      <button className="text" onClick={() => enter('Flights')}>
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
                onChange={ssearch}
                placeholder="Airport, city, or flight"
              />
              <section>
                <h3>
                  {searched.length} {searched.length === 1 ? 'flight' : 'flights'}
                </h3>
                {searched.length > 0 ? (
                  <FlightRows flights={searched} unit={unit} open={open} />
                ) : search ? (
                  <div className="empty">
                    <h2>No matching flights</h2>
                    <p>Try another airport, city or flight.</p>
                  </div>
                ) : (
                  <Empty filtered add={() => showForm()} />
                )}
              </section>
              <p className="foot">Each takeoff-to-landing leg is a separate flight.</p>
            </div>
          )}
          <div hidden={!!screen || nav.tab !== 'Map'} className="stack">
            <Heading title="Your world" sub="One journey at a time." />
            {filter}
            {!filtered.length ? (
              <Empty filtered add={() => showForm()} />
            ) : (
              <>
                <section>
                  <div className="section-line">
                    <h2>
                      {group?.label ??
                        filtered.length + ' flights · ' + s.routes.length + ' routes'}
                    </h2>
                    {group && (
                      <button className="text" onClick={() => drill(group.label, group.flights)}>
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
                            onClick={() => drill(r.label, r.flights)}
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
          {!screen && nav.tab === 'Annual' && (
            <div className="stack">
              <Heading title="Annual summary" sub="A look back, one year at a time." />
              <div className="section-line">
                <label className="pill">
                  <CalendarDays size={18} />
                  <select
                    aria-label="Summary year"
                    value={year}
                    onChange={(e) => syear(Number(e.target.value))}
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
                      {annual.routes.length} routes · {annual.airportCount} airports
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
          {screen?.type === 'drill' && (
            <div className="stack">
              <h1>{screen.title}</h1>
              {all.some((f) => screen.ids.includes(f.id)) ? (
                <FlightRows
                  flights={all.filter((f) => screen.ids.includes(f.id))}
                  unit={unit}
                  open={open}
                />
              ) : (
                <p>No flights remain.</p>
              )}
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
                    <h3>Notes</h3>
                    <p className="card preserve">{f.notes}</p>
                  </section>
                )}
                <div className="card form-rows">
                  <button className="text" onClick={() => showForm({ returnFrom: f })}>
                    <RotateCcw size={17} />
                    Add return flight
                  </button>
                  <button className="danger" onClick={() => sdeleting(f)}>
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
                await persist(f, r)
                sdeleted(null)
              }}
              close={() => stransfer(false)}
            />
          )}
        </Modal>
      )}
      {deleting && (
        <Modal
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
              const last = deleting
              sdb(true)
              void persist(data.flights.filter((f) => f.id !== last.id))
                .then(() => {
                  sdeleted(last)
                  sdeleting(null)
                  afterSheets(goBack)
                })
                .catch(showError)
                .finally(() => sdb(false))
            }}
          >
            Delete flight
          </button>
        </Modal>
      )}
      {message && (
        <Modal title="Couldn’t save your change" close={() => setMessage('')} closeLabel="OK">
          <p role="alert">{message}</p>
        </Modal>
      )}
    </>
  )
}
