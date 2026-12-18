/** Tie stacked sheets to Safari’s Back gesture without putting private drafts
 * into URLs/history.state. Native Escape and visible buttons use the same path. */
type Entry = { id: number; dismiss: () => void }
const entries: Entry[] = []
let next = 0,
  traversing = false,
  queued: (() => void) | undefined,
  installed = false
function reconcile() {
  if (traversing) return
  const key = history.state?.flightbookSheet
  if (key != null && !entries.some((x) => x.id === key)) {
    traversing = true
    history.back()
    return
  }
  if (!entries.length && queued) {
    const fn = queued
    queued = undefined
    fn()
  }
}
function install() {
  if (installed) return
  installed = true
  // Reload starts with no transient UI. Never resurrect a half-written draft.
  if (history.state?.flightbookSheet != null) {
    const state = { ...history.state }
    delete state.flightbookSheet
    history.replaceState(state, '')
  }
  window.addEventListener(
    'popstate',
    (e) => {
      if (traversing) {
        e.stopImmediatePropagation()
        traversing = false
        queueMicrotask(reconcile)
        return
      }
      const top = entries.at(-1)
      if (top && history.state?.flightbookSheet !== top.id) {
        e.stopImmediatePropagation()
        history.pushState({ ...history.state, flightbookSheet: top.id }, '')
        top.dismiss()
        return
      }
      if (history.state?.flightbookSheet != null && !top) {
        e.stopImmediatePropagation()
        queueMicrotask(reconcile)
      }
    },
    { capture: true },
  )
}
export function attachSheet(dismiss: () => void) {
  install()
  const item = { id: ++next, dismiss }
  entries.push(item)
  history.pushState({ ...history.state, flightbookSheet: item.id }, '')
  return () => {
    const index = entries.indexOf(item)
    if (index >= 0) entries.splice(index, 1)
    queueMicrotask(reconcile)
  }
}
export function afterSheets(fn: () => void) {
  queued = fn
  queueMicrotask(reconcile)
}
