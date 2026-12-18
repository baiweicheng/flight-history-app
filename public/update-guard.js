// This file runs in the waiting Service Worker. Scope is a dedicated Flightbook origin.
// A window must never switch the whole registration out from under another window's draft.
self.addEventListener('message', (event) => {
  const legacy = event.data?.type === 'SKIP_WAITING'
  if (!legacy && event.data?.type !== 'FLIGHTBOOK_INSTALL_UPDATE') return
  // The original release sends Workbox's SKIP_WAITING. Guard that message, too.
  event.stopImmediatePropagation()
  const reply = (result) => event.ports[0]?.postMessage(result)
  event.waitUntil(
    (async () => {
      const requester = event.source
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const app = windows.filter((client) => client.url.startsWith(self.registration.scope))
      if (!requester || !app.some((c) => c.id === requester.id)) return reply('unavailable')
      if (app.some((c) => c.id !== requester.id)) return reply('other-windows')
      const next = self.registration.waiting
      reply('applying')
      await self.skipWaiting()
      if (!legacy || !next) return
      // The original first-session client cannot reload itself. Wait *outside* the
      // activate event: awaiting a navigation there can deadlock on that very event.
      if (next.state !== 'activated' && next.state !== 'redundant')
        await new Promise((resolve) => {
          const changed = () => {
            if (next.state !== 'activated' && next.state !== 'redundant') return
            next.removeEventListener('statechange', changed)
            resolve()
          }
          next.addEventListener('statechange', changed)
          changed()
        })
      if (next.state === 'activated') {
        const caller = await self.clients.get(requester.id)
        if (caller?.type === 'window') await caller.navigate(caller.url)
      }
    })().catch(() => reply('unavailable')),
  )
})
