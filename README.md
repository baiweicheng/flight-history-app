# Flightbook

A private, offline-first log of past flights, designed for the iPhone Home Screen. Each takeoff-to-landing leg gets its own entry. Two airports and a local departure date are enough. No App Store account, API key, remote database, or subscription is required.

**[Set up Oracle Cloud, install on iPhone, and move an existing log →](docs/ORACLE_AND_IPHONE.md)**

**[What was fixed and tested in 2.0.1 →](docs/RELEASE_AUDIT.md)**

**[Architecture, data sources and release checks →](docs/ARCHITECTURE.md)**

## Get going

Use Node 24 LTS (minimum 22.12) and npm. From this repository:

```sh
npm ci
npm run dev                         # development; service worker off
npm test                            # domain, map and storage tests
npm run build                       # type check + production PWA
npm run preview                     # production preview on localhost
```

For browser acceptance, run `npx playwright install chromium webkit` (on Linux you may need `npx playwright install --with-deps chromium webkit`), then `npm run build && npm run test:e2e`. Deployment needs **only the contents of `dist/`** on a stable HTTPS origin. Don’t leave a Node dev/preview server running in production.

## Use Flightbook

- **Overview:** total great-circle distance, flight count, airborne time, distinct airports, your three latest flights, shortest/longest ties and most frequent two-way routes.
- **Flights:** search your history by airport, city, airline, flight number or notes. Add, edit, save-and-add-another, create a reverse leg, and delete with Undo.
- **Map:** drag, pinch, use the zoom controls, select or refocus routes, and open the flights for a two-way airport pair. The geography and airport catalog work offline.
- **Annual:** choose its own calendar year for totals, monthly counts, highlights, and a route map. Returning from a drill-down keeps the year; entering from another tab starts with the current year. Overview, Flights, and Map instead share one inclusive all-time, calendar-year, or custom-date filter.
- **Settings:** miles or kilometers; system, light or dark appearance; offline readiness and updates; lossless JSON backup, spreadsheet CSV export, and restore/recovery.

## Keep your data

The VM hosts the application, **not your flight records**. The log is stored in IndexedDB on each device and origin. There is no automatic cross-device sync. Clearing website data, changing hostnames, removing the web app or losing the phone can remove or separate the log. Keep a JSON backup outside the app. A VM backup is not a flight-log backup.

1. In the **old native app**, open **Settings → Backup & export → Export lossless backup** and save the JSON. Do not delete the native app yet.
2. Open the final HTTPS address in Safari and **Share → Add to Home Screen** (enable **Open as Web App** if shown). Launch from the new icon online. In Settings wait for **Ready for offline use on this device**.
3. **Inside the installed PWA**, open **Settings → Backup & export → Import backup**. Choose the JSON, review the counts and select **Merge → Restore**. Compare counts, dates, distances and a corrected flight. Test a full offline relaunch before retiring the original app.
4. Export new JSON backups periodically. If supported, **Share / Save to Files** opens the system share sheet. **Download file** is the alternative. CSV cannot be restored.

Merge adds unseen IDs and keeps the local version when the same ID differs. Separate IDs sharing the same direction and departure date remain separate, with a warning. Replace needs a **second confirmation**, including for an empty backup. If another window changes the log after you review a restore or open a deletion warning, reopen and review it again. A restore that changes the log atomically saves its previous contents under **Recover log from before last restore**. Restoring identical contents leaves that recovery copy alone; it is not an archive.

New edits and merges must fit a single **32 MiB** native-compatible JSON backup. If a change would exceed that limit, the original log and recovery copy are left intact. If Flightbook cannot read its saved journal, choose **Check for recoverable copies**. It can export an intact current log or pre-restore copy independently; it never rewrites damaged local data. Verify the file in a separate browser profile before clearing anything. If neither copy is readable, use your last external JSON backup.

This project now ships a PWA, not an Xcode application. The last native source and its tests remain in Git at [`a5ba4ec`](https://github.com/baiweicheng/flight-history-app/commit/a5ba4ecb98703d617a3decfa292e67b60c5be7cd).
