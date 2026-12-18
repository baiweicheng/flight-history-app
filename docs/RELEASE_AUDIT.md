# Flightbook 2.0.1: audit and user acceptance

**Baseline:** [2.0.0 on GitHub main, `48c30a9`](https://github.com/baiweicheng/flight-history-app/commit/48c30a9b44665e95c639217a7097a265bcbc40a6). **Target:** the offline iPhone Home Screen web app. Findings below were checked against the release build using disposable, synthetic flight logs. No personal log was opened. No cloud VM or live website was changed during testing.

The original release passed its 24 unit tests and all 16 existing browser checks. Those checks did not catch the failures below. This pass used additional source review, before/after reproductions, screen inspection and end-to-end use of a production build. Severity reflects the consequence for the traveller, not code size.

## Data protection and updates

| Priority | Before | What changed and how it was checked |
| --- | --- | --- |
| High | A pending Delete or Replace confirmation could act on another window’s *newer* log, not the one the person had reviewed. | Destructive operations compare the snapshot from the original confirmation inside the write transaction. Two independent windows edited the same disposable log during Delete and Replace; the stale operation was refused and the newer edit survived. |
| High | Updating in another window could reload a draft. Conversely, in a first-install session the worker could switch without the requesting window ever displaying the new app. | Update activation is coordinated at the worker, before switching the whole origin. Only the consenting window reloads; another open Flightbook window blocks activation. Check Settings for the installed version. |
| High | Downloading a previously prepared export after a restore could return the *old* log even though the screen showed the new flight count. | Prepared files are tied to the log they represent. A four-flight export was prepared, a one-flight log restored, and the next backup was checked against the new log. |
| High | Two individually valid backups could be merged into a log too large to export/import under the native 32 MiB limit. Restoring an identical log could also overwrite the only earlier recovery copy. | Oversize writes are refused atomically before replacing either copy; a no-op merge/replace preserves the last **meaningful** recovery. Two valid 17 and 16 MiB synthetic note payloads were rejected as a combined log while the earlier database state remained intact. |
| Medium | A malformed saved journal blocked access even to a valid independent snapshot. | The startup error now offers read-only rescue of either complete, validated snapshot. A damaged current record plus valid recovery was exported and verified without clearing or modifying original storage; two damaged copies do not produce a fake recovery. |
| High | After an interrupted first catalog download, WebKit could activate a worker while only a few cached files existed. “Ready” was not sufficient evidence of a usable offline app. | Readiness now verifies the actual shell, full airport catalog, map and catalog worker. After an interrupted first installation, the app can clean its orphaned app-shell cache without touching flight records. Tests failed the initial download, retried, then opened a new window with the server unreachable and searched the catalog. |

## What a traveller sees

| Area | Failure and fix | Regression evidence |
| --- | --- | --- |
| Route and Annual drill-downs | Lists saved an old set of IDs. A newly logged return flight never appeared under its route, and moving a flight to 2020 left it in the Annual 2024 shortest-flight list. Navigation now stores the route or ranking and its date scope, not a snapshot of IDs. | Added a return, changed the destination of an existing flight, and edited an annual highlight; the list grew or shrank correctly and the selected year survived Back and reload. |
| Longer journals | The entire flight list rendered at once; opening details and going back could drop the reader at the top. Flights render in batches of 60 while search still covers the entire log. Back restores page depth, scroll and focus. The map is not mounted before it is visited. | Imported 360 flights. Expanded to 120, opened a row past the first 60 and returned to that same focused row. Search found the 360th record without loading further pages. |
| Evidence while editing | The editor showed a 17h 40m planning estimate for a synthetic imported flight whose saved corrected time was 2h 8m. Now unchanged routes show the saved duration and its source; changing airports previews a clearly labeled new estimate. | Compared detail and edit views, then swapped the route and checked that the preview changed. |
| Large type, sheets and empty states | At 320 CSS px and 200% text, a row could be 680 px tall with its route squashed to 26 px; Back/Edit captions and month letters also broke apart. Stacked rows, wrapping controls and a labeled horizontal month chart make room for content. Escape dismisses just the top sheet and short confirmations no longer occupy nearly the whole screen. Empty accounts and no-results filters are distinguished. | Rechecked the same flight row, chart, toolbars, focused controls, nested picker, confirmations, single-flight summary and clear-filter flow in narrow viewports on both engines. |
| Historical records and dates | Reselecting an airport with an updated catalogue entry could change a flight’s saved coordinates without changing its evidence. Logging a past flight across the date line could be blocked because the phone was still on yesterday’s date. | Same-ID re-selection keeps the historical snapshot. Tokyo–Honolulu on New Year’s Day was entered from a Honolulu-dated profile, with explicit confirmation that it had already departed; a date still in the future everywhere was refused. The confirmed departure appeared in the correct year and filter. |
| Import and route identity | Duplicate hints missed a pair present only inside an incoming file; punctuation in eligible historical IDs could also collapse two unrelated routes into one group. | Duplicate hints use the chosen final journal but never coalesce distinct IDs. Routes use an unambiguous pair of stable IDs. Synthetic merge/replace cases check added, replaced and reversed legs separately. |
| Airport selection | The first-run list and an Edmonton search could put an erroneous “(Duplicate)YEG” row ahead of the real Edmonton International Airport. | The picker puts actual airport codes/identifiers and usable catalog entries first instead of using the raw file order. Clearly historical entries are still searchable. |
| Map and touch | Polar connections flattened against the top of the projection. On a short landscape phone, the tab bar could receive a tap that visually belonged to **Focus routes**. | Polar portions beyond Mercator’s limit are distinguished from the visible arc; true endpoints remain intact. The map fits the short viewport and its controls stay above the tabs. Whole-world zoom draws and hit-tests each route once even when the base geography wraps; zoomed-in antimeridian panning still works. The New York–Singapore polar example and real browser taps on Focus/+/- exercise both orientations. |
| Navigation and accessibility | “See all” could silently keep an old flight keyword search. Some headings skipped a level and the detail toolbar fell outside page landmarks. | Explicit “See all” clears the keyword but keeps the shared date range; normal tab reentry still remembers search. Flight counts and Notes have proper section headings and the toolbar is a named landmark. |

## Build and installation

- All four pre-existing moderate advisory reports in the **development-only** Workbox glob/matcher chain were removed with a scoped dependency override. This is not a claim of a runtime breach or a guarantee that no vulnerability exists. The production build now fails if its service-worker precache omits a shipped app asset, including the airport catalog, map or worker.
- The VM still serves static files only; flights and recovery copies stay on the device. Backups remain compatible with the native v1 format. No server or client credentials were needed.

## Verification matrix

| Release check | Scope |
| --- | --- |
| Domain, storage, geometry and catalog | 32 unit/integration tests. |
| Production browser acceptance | 25 journeys per engine: **50 cases** across Chromium and WebKit. Includes the actual 2.0.0 → 2.0.1 upgrade, not only a simulated new worker. |
| Packaging | A separate clean checkout, locked npm install, TypeScript, Vite production build, verification of every offline asset and separate runtime/full npm audits. |
| Independent UI pass | 390×664 portrait, 844×390 landscape, 320 px / 200% text, synthetic data only. Physical iOS checks are listed below. |

## End-to-end rehearsal

- **One traveller, two years:** entered Atlanta→Boston on December 31 and its return on January 7 using the real offline catalog. Overview showed two flights, two airports, **1,890 mi and 4h 20m**; the Map had one two-way route and Annual showed one January flight. An independent spherical-distance calculation gave 1,521.2255 km per leg.
- **A new phone profile:** downloaded the actual JSON produced above, started with empty storage in a Honolulu time zone, imported it, rechecked both dates and totals, switched to kilometers and relaunched. It showed **3,042 km**. No debug data injection was used for this journey.
- **Independent five-leg rehearsal:** entered Atlanta→Seattle→Tokyo Narita→Los Angeles→Atlanta and a return entry; verified **30,695 km, 39h 40m, four airports and five flights**, four July departures and one in December. Search, route drill, delete/undo, settings after relaunch, backup→replace→recover and editing after an offline restart were exercised in both engines.
- **Regression coverage:** the suite covers CRUD, return entry, retained backfill dates, search, filters, stats, offline startup, updates, Undo, JSON/CSV, native migration, merge/replace/recovery, concurrent confirmations, accessibility and map gestures. The live pre-update check is enabled by setting `FLIGHTBOOK_PREVIOUS_DIST` to the **2.0.0** production build before running `npm run test:e2e`.
- **Visual evidence:** a manual screenshot inspection accompanied the automated checks. An axe-core 4.14.1 pass reported zero rule violations in nine rendered Chromium views (Overview, Settings, backup, Map, Annual, Flights, detail, edit and airport search); it complements, not replaces, real VoiceOver use.

## Real-device acceptance

Browser automation ran against a local production origin with mobile viewports in Chromium and Linux WebKit. This is **not** physical Safari or a deployed Oracle VM. Before moving the only copy of a log, use this [iPhone and Oracle runbook](ORACLE_AND_IPHONE.md) to:

1. Launch from the final HTTPS hostname with **Add to Home Screen**. In Settings check **Flightbook 2.0.1** and **Ready for offline use**.
2. Create one disposable flight. Check the notch/home indicator, keyboard, Dynamic Type, VoiceOver, an actual pinch, and Share / Save to Files.
3. Close the installed app completely, turn on Airplane Mode, relaunch, search for an airport and verify the flight. Turn networking back on, export JSON and restore a disposable copy before importing your real history.

Do not remove the native app or the original backup until records, totals, dates and a known corrected flight agree on the installed PWA.
