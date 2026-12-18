import type { Airport } from './core'
import { catalogIndex, catalogMatches } from './catalog-search'
let catalog: Promise<ReturnType<typeof catalogIndex>> | undefined
async function load() {
  if (!catalog)
    catalog = fetch('/data/airports.json')
      .then(async (r) => {
        if (!r.ok) throw Error()
        return catalogIndex((await r.json()) as Airport[])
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
    const results = catalogMatches(await load(), query)
    self.postMessage({ id, results })
  } catch {
    self.postMessage({
      id,
      error:
        'The airport catalog could not be opened. Connect once to finish downloading offline data, then retry.',
    })
  }
}
