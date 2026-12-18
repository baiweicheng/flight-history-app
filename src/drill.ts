// Keep the meaning of a drill-down, not a snapshot of the flights that happened to match.
import { inRange, routeKey, stats, type Flight, type Range } from './core'
export type Criterion =
  | { kind: 'shortest' | 'longest' }
  | { kind: 'route'; id: string; label: string }
export function drillRows(all: Flight[], scope: Range, criterion: Criterion) {
  const eligible = all.filter((flight) => inRange(flight.departure, scope))
  if (criterion.kind === 'route')
    return { title: criterion.label, flights: eligible.filter((f) => routeKey(f) === criterion.id) }
  const flights = stats(eligible)[criterion.kind]
  return {
    title:
      (criterion.kind === 'shortest' ? 'Shortest flight' : 'Longest flight') +
      (flights.length > 1 ? 's · tied' : ''),
    flights,
  }
}
