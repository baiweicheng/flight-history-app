import { airportText, code, fold, type Airport } from './core'
export function catalogIndex(airports: Airport[]) {
  // Sort once (off the UI thread), rather than repeatedly sorting every substring match.
  return airports
    .map((airport) => ({
      airport,
      search: airportText(airport),
      code: fold(code(airport)),
      ident: fold(airport.ident),
      duplicate: /\bduplicate\b/i.test(airport.name),
    }))
    .sort((a, b) =>
      a.airport.name < b.airport.name
        ? -1
        : a.airport.name > b.airport.name
          ? 1
          : a.airport.id.localeCompare(b.airport.id),
    )
}
export function catalogMatches(list: ReturnType<typeof catalogIndex>, query: string): Airport[] {
  const q = fold(query).trim()
  if (!q) {
    const results: Airport[] = []
    for (const x of list) {
      if (x.airport.kind === 'large_airport' && !x.duplicate) results.push(x.airport)
      if (results.length === 30) break
    }
    return results
  }
  const tokens = q.split(/\s+/),
    buckets: Airport[][] = Array.from({ length: 7 }, () => [])
  for (const x of list) {
    if (!tokens.every((t) => x.search.includes(t))) continue
    const exact = x.code === q || x.ident === q
    // Keep an explicit lookup of a source ID/code available, including a historical
    // or duplicate-marked record. Ordinary city/name searches should favor real airports.
    const rank = exact
      ? x.duplicate
        ? 1
        : 0
      : x.duplicate
        ? 6
        : x.code.startsWith(q) || x.ident.startsWith(q)
          ? 2
          : x.airport.kind === 'large_airport'
            ? 3
            : x.airport.kind === 'closed'
              ? 5
              : 4
    if (buckets[rank].length < 60) buckets[rank].push(x.airport)
  }
  return buckets.flat().slice(0, 60)
}
