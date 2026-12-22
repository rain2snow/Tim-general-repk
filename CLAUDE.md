# Project: CN Locomotive Maintenance Dispatch

The app lives in `locomotive-dispatch/`. It is a modular rebuild of a single-file `dispatch.html`
from the locomotive planning project; the original is kept unchanged in
`locomotive-dispatch/reference/dispatch.original.html`. The build still produces **one
self-contained HTML file** (`dist/index.html`) that opens from disk or can be emailed.
`locomotive-dispatch/README.md` is the full user/developer guide; read the relevant section
before changing a feature.

## Commands (run in `locomotive-dispatch/`)

```bash
npm install
npm run dev          # Vite dev server
npm run build        # -> dist/index.html (single file, vite-plugin-singlefile)
npm test             # Vitest unit tests (190 at last count), pinned to TZ=UTC in vite.config.js
npm run test:e2e     # builds, then 11 Playwright scripts (parity, plan-editor, theme, assign, handoff, ops, swaps, shift, mobile, shared, shared-state)
npm run analyze -- path/to/STP_Locomotives.csv   # re-bake data/snapshot.json from an STP export
```

Playwright is a dev dependency. `tests/e2e/launch.mjs` picks the browser: its bundled Chromium by
default, the installed Microsoft Edge on Windows (no download), or `E2E_CHANNEL`. The e2e scripts
stub all network requests and accept an optional screenshot directory:
`node tests/e2e/swaps.mjs <dir>`. Run the unit tests and the full e2e suite before every commit.

## Domain vocabulary (use the user's terms)

* **Hub**: a repair shop (or co-located shops) and the plan zones it handles. Defined in
  `data/hubs.json` as 13 hubs grouped into the East / West / South regions.
* **Line point**: a terminal served by a hub. **Never call it a "spoke"**; the user renamed it.
  The method is "hub-and-line-point".
* **Hub (shop) terminal**: the yard a hub's shop works from. It is the nearest station with a
  captive requirement within 60 km of the shop, e.g. MAC→TORMACYAR, EDM→EDMONTON, CHI→KIRYARD
  and MARKHAM (`hubTerminals` in `core/swaps.js`).
* **Tactical**: hub-based actions (shortages, overdue/due inspections, dead units, re-tasks),
  collapsible by region → hub → action.
* **Strategic**: whether each hub is short or in surplus after covering its own stations, plus
  transfers between hubs.
* **Captive plan**: the requirement per location (237 locations), derived from jobs. It is
  editable in the Captive Plan tab.
* **Counted / on hand**: Available units under 4000 hp, excluding slugs (YBU/HBU) and units
  released by the dispatcher. A unit that is LD/DM/DIT (dead) is shown but not counted.
* **STP export**: the source CSV (`STP_Locomotives_*.csv`). The baked snapshot is currently
  2026-11-11.

## Architecture and invariants

* **Layers:**
  * `src/core/` is pure logic with no DOM; it runs in Node and in the browser.
  * `src/ui/` holds rendering and interaction.
  * Dependencies go one way, ui → core, never the reverse.
* **Wiring:**
  * `src/ui/app.js` is the composition root.
  * Modules talk through the `app` object and an event bus in `src/ui/state.js` (`on`/`emit`
    with `'plans' | 'plan' | 'assign' | 'snapshot' | 'data' | 'import' | 'turnover' | 'priorities' | 'sync'`).
  * Popups raise bubbling CustomEvents (`dispatch:assign`, `dispatch:deadhead`,
    `dispatch:consist`, `dispatch:swap`), which `app.js` handles.
* **Engine:** `analyze(stpRows, plan, base2home, options)` in `core/analyze.js`.
  * Options: `now`, `multiHome`, `day`, `lcs`, `assign`, `deadheads`, `consists`.
  * Where a unit counts, highest precedence first: manual deadhead, swap-plan move (expanded
    into deadheads by `swapDeadheads`, a manual deadhead wins), manual assignment (`''` =
    released), consist terminal, train-based home.
* **Lossless re-analysis:**
  * Fleet records keep their raw STP fields in `stp`, and `rowsFromFleet()` rebuilds the rows.
  * With no dispatcher changes, the re-analysed output is **byte-identical** to
    `data/snapshot.json`, and tests check this.
  * So any new optional output field must be added **only when it is present** (spread
    `...(x ? { x } : {})`), never as an empty default.
* **Hub model:** `core/hubs.js`.
  * Short/surplus counts are pool-aware: a shared-job pool's deficit is counted once, at its
    primary station.
  * In-hub cover draws down donors' remaining surplus.
  * Strategic transfers are greedy, nearest hub first.
  * Tactical uncovered units must equal the strategic `residualShort`.
* **Theme:**
  * Colour tokens live in `src/styles/tokens.css`. Dark values sit on `:root`, light values
    under `:root[data-theme="light"]`.
  * **Light is the default.**
  * JS-built HTML uses the `THEME` CSS variables and `tint()` from `core/constants.js`, never
    hard-coded colours.
* **Tests:**
  * Unit tests with exact values are pinned to the frozen
    `tests/fixtures/snapshot-2026-09-23.json`.
  * `current-snapshot.test.js` checks whatever snapshot is baked in.
  * The e2e `parity.mjs` compares the original page against the rebuild; every intentional
    difference has to be normalised there with a comment.

## Dispatcher state (persistence + handoff)

All of it is saved in localStorage and travels in the session handoff file
(`core/session.js`: `{app:'cn-locomotive-dispatch', kind:'session', version:1, ...}`). An import
can **replace** the current session or **merge** with it. On the hosted console all of it except
theme, demand day and snapshot is also shared through `api/state` (feature 15); localStorage is
then the offline copy.

| Key | Contents |
|---|---|
| `cn-dispatch.theme` | light / dark |
| `cn-dispatch.captive-plan.v1` | edited captive plan (incl. `meta.base2home_overrides` train re-homing) |
| `cn-dispatch.assignments.v1` | `{ loco: { k, note, at } }` manual assignments (`k: ''` = released) |
| `cn-dispatch.snapshot.v1` | uploaded / imported snapshot (hosted: an upload is also shared, see feature 14) |
| `cn-dispatch.deadheads.v1` | `{ loco: { to, eta, note, at } }` planned deadheads |
| `cn-dispatch.consists.v1` | `[{ id:'C1', name, k, job, units:[lead first], note }]` |
| `cn-dispatch.swaps.v1` | `[{ id:'W1', hub, point, base, toHub:[], toPoint:[], eta, note }]` swap plans |
| action-plan keys `dead:/short:/insp:/retask:/xfer:` | dispatcher plan text, plus `:done` flags |
| `cn-dispatch.change-log.v1` | this browser's change log `[{ at, by, lines }]`, last 5,000 entries (per browser) |
| `cn-dispatch.turnovers.v1` | the last 5 shift turnovers `[{ by, start, end, text }]` (hosted: also `api/turnovers`) |
| `cn-dispatch.sync-base.v1` | hosted: `{ rev, state }` last synced shared state, so unsent changes survive a reload (per browser) |

When adding dispatcher state, wire up all of the following:

* the store module;
* `analyzeWithPlan` in `app.js`;
* `manualCount()` (the "N manual" header chip);
* `currentSession()`;
* `toShared` / `fromShared` / `MAP_COLLS` and `opError` in `core/changes.js` (a keyed map per
  collection), `describeOp` for its change-log line, and `setLocal` in `ui/sharedState.js`, or the
  new state is neither shared on the hosted console nor logged;
* in `core/session.js`: `buildBundle`, `parseBundle` validation, `summarizeBundle` and
  `combineSessions` (merge keeps each unit in one place, and incoming wins);
* `applyImport` in `ui/session.js`;
* a Fleet tab panel;
* unit tests and an e2e script.

Swap plans saved with the old field names `spoke` / `toSpoke` are still read, through
`normalizeSwap`.

## Features built so far (newest last)

1. Modular rebuild with byte-for-byte parity against the original (dashboard, fleet, Actions
   Required, CSV exports, demand-day toggle, STP CSV upload).
2. CN rail network layer, vector-extracted from CN's Weight Limitations System Map PDF
   (`scripts/network/build_cn_network.py`). It is georeferenced with LCC, affine, cubic and
   thin-plate-spline warping, and has 230 lines coloured by weight class.
3. Hub-and-line-point dispatch: Tactical queue (region → hub → actions) and Strategic view.
4. Road units that are dead (LD) shown as "not counted" under Home terminal here.
5. Snapshot refreshed from STP_Locomotives_4.csv; larger expand triangles on the Dashboard.
6. Editable **Captive Plan** tab: per-location jobs, day-of-week, train re-homing, import/export.
7. Light/dark toggle (light is the default).
8. Manual assignments at a terminal: the popup's Assign tab and a Fleet tab panel.
9. Session handoff export/import (⇅ Data & handoff).
10. Manual deadheads and locomotive consists: popup tabs and Fleet panels.
11. Hub ↔ line point **swap plans**: units due for inspection go to the shop terminal and fit
    replacements come back. The editor modal is opened from the queue, the popup's Deadhead tab
    and the Fleet tab.
12. **★ Priorities, map attention and shift turnover.**
    * `core/priorities.js` ranks every tactical action and strategic transfer into Act now / Today /
      Plan ahead, each with a best fix.
    * `ui/console/priorities.js` is the right panel's default tab, with one-click fixes through the
      `dispatch:*` events, a My desk filter, hub attention badges on the map and Adjust-plan links
      (`openPlanLocation` in `planView.js`).
    * `ui/shift.js` is the Start shift / Hand over chip. The turnover text goes into the session
      file's `note` (`exportSession({ by, note })`), and `applyImport` emits `'import'` so it shows
      at the top of ★ Priorities.
    * Shift, desk, pane and badge settings are per browser (`ui/shiftStore.js`), not in the handoff
      file.

13. **Phones and tablets.** `src/styles/mobile.css` (loaded last) holds every rule for ≤1160 px:
    a two-row header, a bottom Board / Map / Actions bar (`.mtab`, wired in `console/panels.js`),
    panels that lie over the map (full width ≤720 px, side sheets above), count-only hub badges,
    a 4-column dashboard tree and bottom-sheet dialogs. `tests/e2e/mobile.mjs` covers phone
    portrait, phone landscape and iPad.

14. **Shared snapshot on the hosted console.** An STP upload is also `PUT` to `functions/api/snapshot.js`
    (KV binding `DISPATCH_KV`, one key), and `main.js` fetches it before `startApp({ shared })`
    on http(s) only, so file:// opens and the file:// e2e scripts are unchanged. Newest of shared /
    browser / built-in wins; reverting to built-in deletes the shared copy. `tests/e2e/shared.mjs`
    serves dist over a local server that runs the real Pages Functions with an in-memory KV.

15. **Shared dispatcher state and change log.**
    * `core/changes.js` (pure, also bundled into the function): `toShared` / `fromShared` convert
      `currentSession()` to `{ plan, assignments, deadheads, consists, swaps, actionPlans }`, every
      collection a keyed map (consists and swaps by id). `diffState` gives one op
      `{ coll, key, value }` per changed key (`value: null` deletes), `applyOps` is idempotent,
      `describeOps` writes the log lines.
    * `ui/sharedState.js` diffs about 1.2 s after any `'assign' | 'plans' | 'plan' | 'import' |
      'snapshot'` event (5 s at most; typing holds it back), so no mutation path calls the sync. It
      logs locally, then, hosted, `PATCH api/state`. Pull: every 30 s and on tab visible, `?since=rev`.
      Remote changes merge under unsent local ones and wait while a text field, dialog, map popup or
      dirty plan draft is open (`editing()`, `hasUnsavedPlanEdits`). Adopting re-renders and keeps
      the current view; it does not echo because the next diff is empty.
    * `functions/api/state.js`: KV `state` = `{ rev, savedAt, by, state }` (metadata `{ rev }`), one
      `log:<ISO>:<rev>:<id>` key per PATCH (entry in metadata when ≤ 1 KB). `functions/api/log.js` lists
      by UTC day. No compare-and-swap: a same-instant PATCH can lose one op (documented, per-key ops
      keep it small). 2 KV writes per sync.
    * Fleet tab **Change log** panel (`ui/changeLog.js`), and the turnover's moves come from the log
      (`loadChangeLog`); `shiftMoves` is gone.
    * `tests/e2e/pages.mjs` serves all functions for `shared.mjs` and `shared-state.mjs` (two
      dispatchers, real 30 s poll, about 45 s).

16. **Start-shift gate and text turnovers.**
    * `ui/shift.js` covers the app with `#shift-gate` until a shift is started under a name (empty
      name box, never prefilled). Ending a shift returns to it. It lists the saved turnovers.
    * The handover downloads the turnover as a `.txt` (CRLF) and saves it: `core/turnovers.js` (pure:
      `addTurnovers` keeps the last 5, newest first, idempotent by `by` + `end`), `ui/turnoverStore.js`
      (localStorage `cn-dispatch.turnovers.v1`; hosted also `functions/api/turnovers.js`, KV key
      `turnovers`). The newest shows at the top of ★ Priorities until "Got it" (`shift.readTurnover`).
    * The handover no longer writes a session file; an imported session's `note` still shows as before.
    * Every e2e script except `shift.mjs` and `shared-state.mjs` calls `onShift(page)` from
      `tests/e2e/launch.mjs` before loading, so the gate is skipped.

## Gotchas learned

* Leaflet closes a popup when a click's target gets detached from the DOM during the click
  (re-rendered buttons). Call `e.stopPropagation()` in popup click handlers that re-render.
* After saving, terminal popups are rebuilt and reopened; e2e tests wait about 450 ms for
  Leaflet's fade and read the **last** matching popup element.
* `setData()` → `render()` resets to the Console view. To stay on another tab, call
  `showView(...)` after the change.
* Shell heredocs containing text like `.remove()` can trip the safety check. Write patch
  scripts to files and run them instead.
* Quebec is keyed `PQ` in the plan but `QC` in STP (`STATE_FIX` / `displayState`).
* The byte-identity tests depend on the time zone (day counts were baked in UTC); `vite.config.js`
  pins `TZ=UTC` for Vitest. Without it 4 tests fail on a machine east or west of UTC.
* The start-shift gate covers the whole app until a shift is open. A new e2e script must call
  `onShift(page)` (`tests/e2e/launch.mjs`) before `goto`, or fill `#shift-by` and click `#shift-start`.
* The right panel opens on ★ Priorities, which hides `#queue`. A script that reads or clicks the hub
  queue sets `cn-dispatch.prio-pane.v1` to `"queue"` with `addInitScript` (parity and swaps do), and
  parity also turns the map badges off (`cn-dispatch.map-attention.v1`), since they are extra markers.
* Below 1160 px the touch layout in `mobile.css` takes over; the desktop header needs about 1157 px.
* The header has no spare width at 1440 px. The shift chip is two short lines, and the header legend
  hides below 1400 px.
* On a Windows checkout Git converts line endings to CRLF. Patch scripts must match CRLF or
  normalise first.
* `setData()` re-renders and closes map popups. The shared-state sync only adopts remote changes
  when `editing()` is false; an e2e script that waits for a poll must not leave a popup open or a
  text field focused.

## Working conventions

* Develop on the branch `claude/locomotive-dispatch-file-sync-pq3zrv`.
* Commit with a descriptive message and push. Don't open a PR unless asked.
* After a feature:
  * rebuild;
  * send the user screenshots and `dist/index.html`;
  * update the README section for that feature and this file's feature list.
* Keep model identifiers out of commits and files.
* The user's style: short requests that build on the previous feature. Infer sensible
  dispatcher-workflow defaults, state the assumptions made, and offer to adjust.

# Second app: Trail-Only Shop Planner (`trail-only-planner/`)

Rebuild of Tim's Gemini single-file planner (original in `trail-only-planner/reference/`), same stack and
Cloudflare Pages setup as above (Basic Auth middleware, KV binding **`TRAIL_KV`**, `api/state` + `api/activity`).
`trail-only-planner/README.md` is its guide. Commands are the same (`npm test`, `npm run test:e2e`: parity,
accountability, shared). Its accountability log, "committed by" and the Audit tab (formerly Accountability) are the rebuild's
additions; `tests/e2e/parity.mjs` normalises only those. The **next-day commitment check** (`core/commitCheck.js`,
shared collection `checks` keyed by report date) scores yesterday's commitments closed / at shop / missed when a
later day's report loads (`loadFromBuffer` snapshots, `recomputeAll` scores). **Shop Calls** (tab 0, shown as "Shop Breakdown", the default view; `core/shopCalls.js`, shared collection `calls` keyed by report date) walks
the shops region by region, South then West then East (`CALL_REGIONS`; at shop / inbound / nearby shop-truck units), then locks the commitments (the lock also lists Motive Power units as `lock.mp`; the summary email has today / tomorrow / MP boxes and exports as `.eml`); the next-day check scores the lock
and counts a unit still on a train to its shop as `IN_TRANSIT` (late, left out of the rates). E2E scripts click the
explorer tab after load. Do not push to Cloudflare-built branches until Tim approves the design (his build limits). Hosted sync is manual (Tim's KV limits): only the header **⇅ Sync** button (`syncNow`) writes or polls KV; page
open does one `GET api/state`, which also carries the newest 500 log entries (`RECENT_LOG_KEEP`, kept in the `state` value) so other planners' Action Log lines show without a Sync; a failed page-open read keeps the page hosted (`unreached`: badge "Shared plan not loaded", next Sync does a full GET and merges; the sample fallback becomes the base so it is never sent). Loading a report on a copy last read > 4 h ago (`copyAge`) confirms and offers a Sync first; PATCH runs `rebaseReportOps` so the report the server had stays `report.previous` for Compare when the loading window was behind. Never add automatic KV calls. The middleware serves pages with `Cache-Control: no-store` (stale-build fix), and `ui/updateCheck.js` compares `version.json` (static, emitted by the build-stamp plugin) on tab focus to offer a reload. **↺ Revert** (`revertAll`, hosted only) resets to the sync base and drops the outbox; **⟲ History** (`ui/syncHistory.js`) lists the last 10 synced plans (KV ring `hist:<rev % 10>`, was 5 before v1.5.67, one extra write per Sync; list read only when opened) and restores one as a new rev (`POST api/state?rollback=<rev>`, log kind `ROLLBACK`); `beforeunload` warns when unsynced changes would be lost. Tabs LRC Email and Shift Compliance are retired in the rebuild (`retireOldTabs`: hidden, not removed, tabs renumbered 0-5; e.g. Audit is now 4). **Unit Map** (tab 5, `ui/mapView.js`, `core/unitMap.js`, `data/cn-network-lite.json`): SVG of units by present station over CN lines and a Natural Earth province/state basemap (`data/basemap.json`), no tiles (offline); missing stations via `core/placeLookup.js` (`stationExtra.js` hand list, `data/places.json` GeoNames gazetteer, then planner-placed per browser). Overlapping locations merge per zoom (`clusterPlaces`); side panel lists locations most urgent first, Find box, full screen, pinch zoom; the view box keeps the canvas shape (no letterbox maths). Below 720 px the header is not sticky. Audit has a Closed-by-shop summary (`shopRecord`). Compare 2 Reports shows closed v committed per shop under its cards (`checkForCompare`, `shopRecordInOrder`). The Network Shop Pit Availability strip is retired (hidden by `retireOldTabs`). Header **⬇ Offline copy** (`ui/offlineCopy.js`) downloads the planner as one offline .html (hosted: the served page; from disk: the page as loaded). Shop network additions (`LEGACY_NETWORK` off): Waterloo `WRL` as an 11th shop, units with no shop mapped to the
nearest repair location (`core/nearestShop.js`, `shopBasis` on the unit, no slot), Saskatchewan line points (tiers T5/T6, station in SK) planned to SYM over the LMS tag and distance (`PROVINCE_SHOP`, basis `PROVINCE`, shown "≈ province"), and WCT + KIR as one LRC tab `CHI`
(`LRC_GROUPS`); parity runs with `__TRAIL_LEGACY_NETWORK__` set. Manual plan override `poolOverride` (SERVICE / HEAVY, sets `isHeavyPool` in `allocate`). Manual ETA window override: `etaWindowOverride` on a unit override (Inspector), applied in `allocate` before tiering (`etaOverride` / `etaOffsetDaysReport` on the unit, only when set). Every new log kind must be added to `LOG_KINDS` in `core/shared.js`, or `api/state` rejects the Sync. The repository is public: do not commit real LMS
reports beyond the built-in Dec 02 sample.
