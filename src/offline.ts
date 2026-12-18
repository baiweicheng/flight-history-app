import { useEffect, useState } from 'react'

const ready = 'Ready for offline use on this device.'
const missing =
  'Offline files are incomplete. Reopen online in normal Safari or the Home Screen app. Do not clear your flight data.'
const cacheForScope = (name: string, scope: string) =>
  name.startsWith('workbox-precache-') && name.endsWith(scope)
async function completeCache(scope: string) {
  const names = (await caches.keys()).filter((name) => cacheForScope(name, scope))
  const essentials = [
    '/index.html',
    '/manifest.webmanifest',
    '/data/airports.json',
    '/data/world.json',
    ...Array.from(
      document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]'),
      (el) => new URL(el.src).pathname,
    ),
    ...Array.from(
      document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'),
      (el) => new URL(el.href).pathname,
    ),
  ]
  for (const name of names) {
    const urls = (await (await caches.open(name)).keys()).map((r) => new URL(r.url).pathname)
    if (
      essentials.every((path) => urls.includes(path)) &&
      urls.some((path) => path.startsWith('/assets/catalog.worker-'))
    )
      return true
  }
  return false
}
const preparing = 'Preparing offline access. Keep Flightbook open online until ready.'
export function useOffline() {
  const [offline, set] = useState(preparing)
  const [update, setUpdate] = useState<(() => void) | null>(null)
  useEffect(() => {
    if (!('serviceWorker' in navigator)) {
      set('Unavailable in this browser. Open the HTTPS site in Safari.')
      return
    }
    if (import.meta.env.DEV) {
      set('Development preview. Offline installation is enabled in the production build.')
      return
    }
    const sw = navigator.serviceWorker
    let live = true
    let registration: ServiceWorkerRegistration | undefined
    let observed: ServiceWorker | null = null
    let applying: ServiceWorker | null = null
    let port: MessagePort | undefined
    let timer: number | undefined
    let lastCheck = Date.now()
    let verified: ServiceWorker | undefined
    let reloading = false
    let activation: ServiceWorker | null = null
    const reloadApplied = () => {
      if (!live || reloading || !activation || activation.state !== 'activated') return
      reloading = true
      cancelRequest()
      window.location.reload()
    }
    const cancelRequest = () => {
      window.clearTimeout(timer)
      port?.close()
      port = undefined
      applying = null
    }
    const refresh = () => {
      if (!live || !registration) return
      const waiting = registration.waiting
      if (
        sw.controller &&
        registration.active?.state === 'activated' &&
        sw.controller.scriptURL === registration.active.scriptURL &&
        verified !== sw.controller
      ) {
        const worker = sw.controller
        verified = worker
        void completeCache(registration.scope)
          .then((ok) => {
            if (live && !applying && sw.controller === worker) set(ok ? ready : missing)
          })
          .catch(() => {
            if (live && !applying) set(missing)
          })
      }
      if (!waiting || !registration.active) {
        setUpdate(null)
        return
      }
      setUpdate(() => () => {
        if (applying) return
        if (waiting !== registration?.waiting) {
          refresh()
          return
        }
        const channel = new MessageChannel()
        port = channel.port1
        applying = waiting
        set('Checking for other open Flightbook windows…')
        const fail = (message: string) => {
          if (!live) return
          cancelRequest()
          set(message)
        }
        // Keep Install available for a retry. The waiting worker checks *all* same-scope
        // windows, including older clients that do not support a tab-coordination protocol.
        port.onmessage = ({ data }) => {
          if (!live) return
          if (data === 'other-windows')
            fail(
              'Save any edits and close other Flightbook windows, then tap Install app update again.',
            )
          else if (data === 'applying') set('Installing the app update…')
          else fail('The update could not be installed. Reopen Flightbook online and try again.')
        }
        timer = window.setTimeout(
          () => fail('The update did not finish. Reopen Flightbook online and try again.'),
          15000,
        )
        try {
          waiting.postMessage({ type: 'FLIGHTBOOK_INSTALL_UPDATE' }, [channel.port2])
        } catch {
          fail('The update could not be installed. Reopen Flightbook online and try again.')
        }
      })
    }
    const changed = () => {
      if (!live) return
      if (applying && sw.controller === applying) {
        if (activation !== sw.controller) {
          activation?.removeEventListener('statechange', reloadApplied)
          activation = sw.controller
          activation.addEventListener('statechange', reloadApplied)
        }
        reloadApplied()
        return
      }
      refresh()
    }
    const stateChanged = () => {
      if (!live) return
      if (observed?.state === 'redundant' && !registration?.active) {
        // An interrupted first precache can leave only a prefix of this release's assets.
        // Remove only an orphaned app-shell cache, never an active cache or the IndexedDB log.
        // Otherwise WebKit may reuse the partial entries on retry without persisting the shell.
        const scope = registration?.scope
        void (async () => {
          if (scope && !sw.controller) {
            const current = await sw.getRegistration(scope)
            if (
              !current?.active &&
              !current?.waiting &&
              (!current?.installing || current.installing.state === 'redundant')
            ) {
              const names = await caches.keys()
              await Promise.all(
                names.filter((n) => cacheForScope(n, scope)).map((n) => caches.delete(n)),
              )
            }
          }
        })()
          .catch(() => {})
          .finally(() => {
            if (live) set('Offline setup did not finish. Check storage and reopen online to retry.')
          })
      }
      refresh()
    }
    const found = () => {
      observed?.removeEventListener('statechange', stateChanged)
      observed = registration?.installing ?? registration?.waiting ?? registration?.active ?? null
      observed?.addEventListener('statechange', stateChanged)
      refresh()
    }
    const check = () => {
      if (
        document.visibilityState === 'hidden' ||
        !navigator.onLine ||
        !registration ||
        Date.now() - lastCheck < 60_000
      )
        return
      lastCheck = Date.now()
      void registration.update().catch(() => {
        /* Keep the working offline version. */
      })
    }
    sw.addEventListener('controllerchange', changed)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('online', check)
    void sw
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((r) => {
        if (!live) return
        registration = r
        r.addEventListener('updatefound', found)
        found()
        void sw.ready.then(found)
      })
      .catch(() => {
        if (live) set('Offline setup failed. Open the HTTPS site online and retry.')
      })
    return () => {
      live = false
      cancelRequest()
      activation?.removeEventListener('statechange', reloadApplied)
      observed?.removeEventListener('statechange', stateChanged)
      registration?.removeEventListener('updatefound', found)
      sw.removeEventListener('controllerchange', changed)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('online', check)
    }
  }, [])
  return { offline, update }
}
