import { useEffect, useState } from 'react'
import { registerSW } from 'virtual:pwa-register'
export function useOffline() {
  const [offline, set] = useState(
      'Preparing offline access. Keep Flightbook open online until ready.',
    ),
    [update, supdate] = useState<(() => void) | null>(null)
  useEffect(() => {
    let live = true
    if (!('serviceWorker' in navigator)) {
      set('Unavailable in this browser. Open the HTTPS site in Safari.')
      return
    }
    if (import.meta.env.DEV) {
      set('Development preview. Offline installation is enabled in the production build.')
      return
    }
    const apply = registerSW({
      immediate: true,
      onNeedRefresh() {
        if (live)
          supdate(() => () => {
            void apply(true)
          })
      },
      onOfflineReady() {
        if (live) set('Ready for offline use on this device.')
      },
      onRegisteredSW(_url, r) {
        if (r) {
          void navigator.serviceWorker.ready.then(() => {
            if (live) set('Ready for offline use on this device.')
          })
          const observe = () => {
            const w = r.installing
            if (!w) return
            w.addEventListener('statechange', () => {
              if (live && w.state === 'redundant' && !navigator.serviceWorker.controller)
                set('Offline setup did not finish. Check storage and reopen online to retry.')
            })
          }
          r.addEventListener('updatefound', observe)
          observe()
        }
      },
      onRegisterError() {
        if (live) set('Offline setup failed. Open the HTTPS site online and retry.')
      },
    })
    return () => {
      live = false
    }
  }, [])
  return { offline, update }
}
