import { airportText, code, fold, type Airport } from './core'
let catalog: Promise<{ airport: Airport; search: string }[]> | undefined
async function load() {
  if (!catalog)
    catalog = fetch('/data/airports.json')
      .then(async (r) => {
        if (!r.ok) throw Error()
        return ((await r.json()) as Airport[]).map((airport) => ({
          airport,
          search: airportText(airport),
        }))
      })
      .catch((e) => {
        catalog = undefined
        throw e
      })
  return catalog
}
self.onmessage = async (e: MessageEvent<{ id: number; query: string }>) => {
  const { id, query } = e.data
  try {
    const list = await load(),
      q = fold(query).trim(),
      tokens = q.split(/\s+/)
    const rank = (a: Airport) => {
      const c = fold(code(a))
      return c === q || fold(a.ident) === q
        ? 0
        : c.startsWith(q)
          ? 1
          : a.kind === 'large_airport'
            ? 2
            : a.kind === 'closed'
              ? 4
              : 3
    }
    const results = q
      ? list
          .filter((x) => tokens.every((t) => x.search.includes(t)))
          .map((x) => x.airport)
          .sort((a, b) => rank(a) - rank(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
          .slice(0, 60)
      : list
          .filter((x) => x.airport.kind === 'large_airport')
          .slice(0, 30)
          .map((x) => x.airport)
    self.postMessage({ id, results })
  } catch {
    self.postMessage({
      id,
      error:
        'The airport catalog could not be opened. Connect once to finish downloading offline data, then retry.',
    })
  }
}
