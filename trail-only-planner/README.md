# Trail-Only Locomotive Shop Planner

Visibility and accountability for trail-only locomotive defects: which units can be fixed in the next
48–72 h, at which shop, who has committed to address each one, and whether it actually got done.

This is a modular rebuild of the single-file planner made in Gemini (PROJECT.md v1.4), kept unchanged in
[`reference/trail-only-planner.original.html`](reference/trail-only-planner.original.html). It is built
the same way as the locomotive dispatch console (`../locomotive-dispatch`): Vite, plain JS modules split
into `src/core` (pure logic, runs in Node) and `src/ui` (DOM), one self-contained `dist/index.html`, and
Cloudflare Pages Functions for the login and the shared state.

## Quick start

```bash
npm install
npm run dev        # local dev server (no shared state: saved in the browser)
npm run build      # -> dist/index.html (single file, opens from disk or by email)
npm test           # unit tests, incl. the 21 self-tests of the v1.4 spec, pinned to UTC
npm run test:e2e   # builds, then parity with the original, accountability, hosted two-planner sync
```

The e2e scripts use Playwright's Chromium (Edge on Windows). `E2E_CHANNEL` or `E2E_EXECUTABLE`
(a Chromium binary) override it. Each script takes an optional screenshot folder:
`node tests/e2e/accountability.mjs shots/`.

## What it does (unchanged from v1.4)

1. **Triage Workbench**: every unit on the LMS *Trail Only Preformatted Report* (.xlsx or .csv, strict
   17-column schema), deduplicated, tiered T1–T6, given a planner decision and a pit slot at one of the
   10 shops; 8 KPI cards, 7 multi-select filters, inline ✓ Commit / quick-fix / yard-hold buttons.
2. **Regional LRC Email Dispatch**: day-first Outlook tables per shop mailbox, copy as rich HTML, CSV.
3. **Shift Compliance Auditor**: yesterday's allocated units scored Closed / Staged / Escaped.
4. **Linepoint Shop Truck**: T5/T6 units a mobile truck can fix.
5. **Compare 2 Reports**: notes newly generated, closed and still open.
Plus pit capacity / carryover, the hash-stamped `.json` shift handoff, and **Verify Rules (21/21)**.

## What the rebuild adds: accountability

* **Who is planning?** On first open each browser asks for the planner's name (header chip to change it).
* **Every change is logged** with name and time: commitments and withdrawals, quick-fix confirmations,
  yard holds, manual shop, notes, pit capacity, shift date, winter priority, report loads, audit baseline.
* **"Committed by"** shows on the triage and shop-truck rows (`✓ Committed · Dana · Dec 11, 14:03`) and in
  the LRC email (`[COMMITTED — Dana]`), so a shop knows whom to call.
* **6. Audit** tab: commitments in force with owner, age and today's status (open, at the target
  shop, or *cleared from the report*, i.e. addressed); **priority units without an owner** (FRA overdue, or a
  pit slot today/tomorrow, not committed) with a one-click commit; per-planner summary and filter; the
  searchable activity log; CSV export.
* **Inspector** shows the unit's accountability history.
* **LRC emails leave out empty sections**: a Section A / B / C (or a NOC exceptions day) with no units is not
  printed, instead of a "None scheduled" table. The day banner still shows its unit count. Self-test AT-14 checks this.
* **5. Compare 2 Reports** also counts **unique locomotives** with new notes (and how many are new to the
  report) and with closed notes (and how many cleared off the report): one locomotive can carry several notes.
  When a later day's report is loaded, Compare fills itself in: **File A = the report it replaced, File B = the
  new one** ("Auto: previous report vs today"). Picking files by hand overrides it; **Previous vs Today** brings it
  back. The previous report is kept (localStorage, and shared as `report.previous` on the hosted site).
* **Nothing is lost on reload**: report, commitments, caps and the log are kept in localStorage
  (the original reset on every reload).

Commitments live on the unit, so they carry over when the next day's report is loaded; a committed unit
that is no longer on the report shows as addressed until someone releases it.

### Next-day commitment check

When a report dated a later day than the current one is loaded (drop zone or file picker), every
locomotive committed on the outgoing report is scored against the new one (`src/core/commitCheck.js`):

| Outcome | Meaning |
|---|---|
| **Closed** | no longer on the trail-only report (the defect was closed in SAP-PM) |
| **At shop, not closed yet** | still on the report, but at the shop it was committed to (direct, or metro hub when transfer is on) |
| **Missed** | still on the report and not at that shop |

* The check is kept per new report date (newest 30), shared with every planner on the hosted site, and
  runs once per report date: re-loading the same day's report does not score it again.
* **6. Audit → Next-day check**: the latest check (or any earlier one, or all of them) with
  closed / at shop / missed counts and closed rate, a row per unit (who committed, when, the committed shop
  and where it is now), and each planner's **track record**. The planner filter applies.
* The tab shows a red **"N missed"** flag; a missed commitment stays in force and shows
  **"Missed N days running"** until it is closed or released.
* The activity log gets one summary line and a line per unit (**Check: closed / at shop / missed**), which
  also show in the Inspector history. **Export Check (.csv)** exports the selected check(s).
* The committer and time come from the log; a commitment made before logging started shows as *Not recorded*.

## What the rebuild adds: shop network

* **Waterloo (WRL, Bryant shop, Waterloo IA)** is an 11th target shop: in the capacity table, shop filter,
  Inspector override and LRC tabs, and `WATERLOO IA` counts as at the shop. Its mailbox (`WATERLOO-LRC`),
  50/50 caps, no LVVR and no metro transfer are **placeholders**: edit them under Adjust Pit Capacity.
* **Nearest repair location**: a unit the rules leave with no shop (line point units, untagged trains to
  non-shop stations) is given the closest shop, marked **≈ nearest** in the triage (hover for why) and
  explained in the Inspector. Distance is straight-line km from the train destination (on a train) or the
  present location, using station coordinates from the dispatch console. A station not in that table uses
  a rough point for its state / province, then the LMS subregion's shop. The mapping takes no pit slot and
  does not change the action. Exception units that were on the NOC tab now go to that shop's email.
  (`src/core/nearestShop.js`; `scripts/build-station-geo.mjs` regenerates `src/core/stationGeo.js`.)
* **Saskatchewan goes to SYM**: a line point unit (sitting in a non-shop yard, or on a train to a non-shop
  station) whose station is in Saskatchewan is planned to SYM, not EDM, whether the LMS tag says EDM or
  Edmonton is closer. It is marked **≈ province** in the triage and Shop Breakdown and explained in the
  Inspector. A unit on a train to a shop or metro yard (e.g. Saskatoon to Thornton) keeps that shop, and a
  planner's manual shop override still wins. Rule table: `PROVINCE_SHOP` in `src/core/nearestShop.js`.
* **Manual shop override** also offers **MP — Motive Power handles it** (no shop; action "Motive Power to
  Handle", listed on the NOC / MP exceptions email and under Motive Power in the lock summary) and **Not
  assigned — no shop** (no shop, no nearest mapping, action "Not Assigned (Planner)").
* **WCT + KIR** share one LRC tab and email ("WoodcrestLRC + Kirk_Yard_Service_pit"): both shop blocks, both
  mailboxes in Copy "To:", and the CSV export covers both (`LRC_GROUPS` in `constants.js`).
* The parity e2e sets `globalThis.__TRAIL_LEGACY_NETWORK__` to compare against the original 10-shop planner;
  `tests/e2e/network.mjs` covers the additions.

## What the rebuild adds: shop calls, lock and next-day check

The app opens on **0. Shop Breakdown** (formerly Shop Calls; each row shows the unit's status, e.g. LD, and its current location; shop truck candidates show their arrival and are sorted by it: in a yard now, then by train ETA, no ETA last, `arrivalRank`), the orchestrator's daily routine with motive power and the shops:

1. Load today's report. Yesterday's locked commitments are checked against it automatically.
2. **Call each shop** (WCT + KIR are one call), region by region as Tim asked: South (WCT + KIR, PRO, MEM, WRL),
   then West (SYM, EDM, THO, PRG), then East (MAC, TAS) (`CALL_REGIONS` in `core/constants.js`; the chips carry
   region labels, and the all-shops export and lock email follow the same order). Each call lists what is **at the shop now**, what is
   **inbound by train** (soonest first) and the **line point units nearby** that a shop truck could reach
   (shop-truck work first, nearest first, with straight-line km). Commit units from the list; a row opens
   the Inspector for notes. **Mark call done ▸** moves to the next shop; the chips show progress and
   committed / total per shop.
3. **Lock in & send** freezes the commitments (shared collection `calls`, keyed by report date) and shows
   one summary email: boxes at the top for planned today / tomorrow / day +2 and later / Motive Power / total,
   then one block per shop (with its today / tomorrow split) and a **Motive Power** section listing every unit
   whose manual shop override is MP (`lock.mp`, committed or not). Buttons: Copy rich HTML (paste formatted into Outlook), Download rich HTML (.html, with the To: line), Copy "To:" (shop
   mailboxes plus NOC-MP-DESK when MP has units), **Export email (.eml)** (opens in Outlook as an unsent
   message with To, Subject and the HTML body) and CSV (MP units included). A commitment changed after the
   lock is flagged until you re-lock.
4. When the next report loads, **6. Audit → Next-day check** scores the locked list (or the
   commitments in force when nothing was locked): closed, at shop, **train not arrived (late, not counted)**
   or missed. Closed rate and compliance leave late trains out, and a late train does not extend a
   "missed N days running" streak. The Shift Compliance Auditor (tab 3) treats a unit still on a train to
   its planned shop the same way.

Code: `src/core/shopCalls.js` (pure), `src/ui/shopCallView.js`; `tests/e2e/calls.mjs` walks the whole day.

## Hosting on Cloudflare Pages (same as the dispatch console)

Create a second Pages project from this repository:

| Setting | Value |
|---|---|
| Root directory | `trail-only-planner` |
| Build command | `npm run build` |
| Build output | `dist` |
| Variables | `AUTH_USER`, `AUTH_PASS` (the login, as for the dispatch console) |
| KV binding | `TRAIL_KV` → a new KV namespace (Storage & Databases → KV) |

Pages picks up `functions/` automatically:

* `functions/_middleware.js`: HTTP Basic Auth on the whole site (refuses everything if the variables are unset).
* `functions/api/state.js`: the shared plan. `GET` → `{ rev, state, log }` (`?since=rev` → 204 when unchanged);
  `PATCH { by, ops, entries }` applies per-key ops (`src/core/shared.js`) and writes the log entries.
  KV keys: `state` (which also holds the newest 500 log entries, `RECENT_LOG_KEEP`, so the page-open read brings
  the Action Log and "committed by" names with no extra KV call), and one `log:<ISO time>:<rev>:<id>` per change.
* `functions/api/activity.js`: `GET ?from&to` (UTC days, default last 14) → the log, oldest first.

Shared: the loaded report, shift date, winter priority, pit capacity, every unit override (commitments,
notes, holds, manual shop, quick fixes) and the audit baseline. Per browser: filters, open tab, LRC email
toggles. **Nothing is sent or fetched automatically** (it used up the Workers KV free limits): opening the
page reads `api/state` once, and after that changes wait in the browser (kept across reloads) until the
planner presses **⇅ Sync (N)** in the header, which sends them and brings in the other planners' changes and
the log since the last sync. The badge shows "N changes not synced". Edits to different units
merge; KV has no compare-and-swap, so two edits to the same unit in the same instant keep the later one.
Without the KV binding the API answers 503 and the planner works on its own (saved in the browser).
Opened from disk, everything is saved in that browser only.

Free plan budget: each change costs 2 KV writes (state + log), so about 500 changes a day.

## Layout

```
data/sample-2026-12-02.json   built-in Dec 02 report (.xlsx base64 + .csv) used by the sample and self-tests
src/core/   constants, xml (xlsx reader), ingest (M1), canonicalize (M2), classify (M3), allocate (M4),
            vault (M5), compliance (M7), noteDiff (M8), filters, format, lrcHtml, exports, selfTests,
            shared (shared state + log), accountability, commitCheck (next-day check)
src/ui/     app (composition root), state, triage, dashboard, inspector, lrcView, complianceView,
            shopTruckView, compareView, modal, selfTestDrawer, accountabilityView, identity,
            persist (localStorage), sharedState (save / sync / log)
functions/  Pages Functions
tests/      unit (Vitest) and e2e (Playwright: parity, accountability incl. the next-day check, shared)
```

## Verification

* `tests/unit/selfTests.test.js` runs AT-01..AT-21 in Node. **AT-05 was failing in the original** (it
  compared slot ranks in report order, CN2986 #2 before CN3066 #1); the rebuild sorts by rank, so 21/21 pass.
* `tests/e2e/parity.mjs` drives the original and the rebuild side by side (KPI cards, filters, sort,
  inline buttons, Inspector, capacity, every LRC email, a next-day report, the audit, the note diff and all
  exports) and compares the HTML: 200 checks. The only normalised differences are the "committed by" texts.
* The .xlsx reader no longer needs the browser's DOMParser (`src/core/xml.js`), so ingest runs in Node too.

## Storage keys (localStorage)

| Key | Contents |
|---|---|
| `trail-planner.planner.v1` | the planner's name |
| `trail-planner.plan.v1` | report rows, shift date, winter priority, caps, overrides, audit baseline, next-day checks, LRC toggles |
| `trail-planner.activity.v1` | accountability log (last 5,000 entries) |
| `trail-planner.sync-base.v1` | hosted: last synced server state, so unsent changes survive a reload |
| `trail-planner.outbox.v1` | hosted: log entries not yet sent |

The Regional LRC Email Dispatch tab also has **Download Rich HTML (.html)** next to the 1-click copy (rebuild network only;
`richHtmlDocument` in `core/exports.js` wraps the email body as a standalone page).

## Version number

Every build stamps the header version as `v1.5.<build>` (`vite.config.js`, `build-stamp` plugin). The build number is
the git commit count, so each Cloudflare push gets a higher number; on a shallow clone it falls back to the UTC build
time (`YYMMDDHHmm`). Hover the version to see the commit and build time.

## Fresh page after a deploy (no stale cache)

The login middleware (`functions/_middleware.js`) serves the page and `version.json` with
`Cache-Control: no-store` (no ETag), so a browser never shows an old build from its cache; before this,
a normal window could keep an old copy that only a private window avoided. Each build also writes
`dist/version.json` (`{ version, sha, builtAt }`). On the hosted site, `ui/updateCheck.js` reads it a minute
after the page opens and whenever the tab comes back into view (at most every 2 minutes; a static file, no
KV). If a newer build is live, a banner offers **Reload**, which saves unsynced changes in this browser first.
Other planners' changes still arrive only with **⇅ Sync** (or on page open).

## How changes travel between windows, and ↺ Revert

Each browser window (a private/incognito window is its own browser) keeps its edits to itself until **⇅ Sync**
sends them. Another window sees them after its own **⇅ Sync** or a reload (page open reads the shared plan once).
Nothing travels by itself (KV limits). The badge's tooltip says this when changes are waiting, and closing or
reloading a window with unsynced changes asks first (a private window loses them when closed).
**↺ Revert** (next to Sync, hosted only) discards this window's unsynced changes after a confirm and goes back
to the last synced plan (as of the last Sync, or as loaded when the page opened). It makes no request; the
discarded changes' log entries are dropped too. The page-open read waits up to 15 s. If it fails (timeout,
network, server error) the page still counts as the shared site: it shows this browser's copy (or the built-in
sample in a fresh window), the badge says **Shared plan not loaded: press ⇅ Sync**, and the next Sync loads the
shared plan with any changes made meanwhile on top. The sample shown meanwhile is never sent as the shared
report (before v1.5.69 a failed read dropped the page to a private copy, and a fresh window showed Dec 02).

What a new window shows depends on what was synced: a report loaded in one window reaches the site, and so
survives a deploy, a private window or another planner, only once that window presses **⇅ Sync**. A
Cloudflare per-build preview link (`<hash>.<project>.pages.dev`) is a different site to the browser, with its
own saved copy, so use the main site address.

**Loading a report on an old copy.** Compare 2 Reports takes as its earlier report the one this window had when the
new one loaded. A window left open since an older report (say Dec 19, while another planner loaded and synced Dec 21)
would pair Dec 22 with Dec 19. Two guards: loading a report in a window whose copy of the shared plan was last read
more than 4 hours ago (or never loaded) asks first, and **OK** syncs before loading (a Sync the planner chose; no
automatic KV call). And on Sync the server keeps the report it actually had as the earlier report when that is the
later one (`rebaseReportOps` in `src/core/shared.js`), and the window gets it back in the same Sync. The next-day
commitment check is computed in the loading window, so for it the Sync-first answer is the one that counts.

## Audit: closed by shop

Under the next-day check's summary boxes, **Closed by shop** lists each committed shop as closed / committed
(`shopRecord` in `core/commitCheck.js`), most closed first, for the selected check and planner filter.

## Retired tabs: LRC Email and Shift Compliance

Tim also retired the **Network Shop Pit Availability** strip above the tabs (hidden in `retireOldTabs`; pit caps and
carryover stay under the header's Adjust Pit Capacity).

Tim retired tabs 2 (Regional LRC Email Dispatch) and 3 (Shift Compliance Auditor): the Shop Breakdown lock
email and the Audit tab's next-day check do their jobs. In the rebuild (`LEGACY_NETWORK` off) `retireOldTabs()`
in `ui/app.js` hides both tabs, the Shift Compliance KPI card and the header Audit Prev Plan button, and
renumbers the rest: 0. Shop Breakdown, 1. Triage Workbench, 2. Linepoint Shop Truck, 3. Compare 2 Reports,
4. Audit, 5. Unit Map. `switchMainView` sends `lrc` / `compliance` to the workbench. The code stays for the
legacy parity run.

## Unit Map (tab 5, was 7)

`ui/mapView.js` + `core/unitMap.js`. Every unit is drawn at its present station (`STATION_GEO`; a station
not on file falls back to its state / province point and gets a dashed ring) over the CN network lines
(`data/cn-network-lite.json`, trimmed from the dispatch console's network). It is an SVG with no map tiles,
so it works offline and from disk. One circle per location, sized by unit count and coloured by the most
urgent group there. **Colour by**: Shop plan (committed / slot today / tomorrow / later / MP or not assigned /
no slot), Unit status (dead / DH-LH-SS / on a train / in a yard) or Defect type (FRA / Heavy Bay /
inspection / other). Filter by target shop, click legend items to hide groups, optional dashed lines from
on-train units to their destination. View settings are not saved or shared. Removed in legacy mode.

**Getting around.** Opening the tab scrolls the map up under the header and sizes it to the rest of the
window; **⛶ Full screen** gives it the whole window (Esc or the button leaves). Scroll, pinch (two fingers)
or the +/− buttons on the map zoom, one pointer drags, Fit resets. The view box always keeps the canvas's
shape, so drag, wheel, pinch and 📍 placing convert screen points with one scale and no letterbox offset.
Locations whose circles would overlap at the current zoom merge into one ringed marker
(`clusterPlaces` in `core/unitMap.js`, greedy, biggest first, recomputed when the zoom changes); clicking it
zooms in and lists its locations. Station names show beside markers once zoomed in to a third of the full
view. Shop rings sit under the unit markers and the shop codes above them.

**Side panel.** With nothing selected it lists every location, most urgent colour group first, with its
count per group, then the units with no known location. **Find** (unit number, train or station) filters
that list; Enter takes the first hit, and a unit zooms to its location with its row highlighted. Clicking a
location (marker or list) zooms to it and lists its units; a unit opens the Inspector; **‹ All** goes back.

**Phones.** Below 720 px the dark header scrolls away instead of staying pinned, the tabs scroll sideways in
one row, the legend scrolls in one row, and in full screen the list sits under the map.

**Underlay and locations.** Under the rail lines sits a province / state map with the large lakes
(`data/basemap.json`, Natural Earth 1:50m, public domain, built by `scripts/build-basemap.py`). A station not
in `STATION_GEO` is placed, in order, from `core/stationExtra.js` (hand-placed CN stations and sidings,
about ±10 km), then the places gazetteer (`data/places.json`, GeoNames cities1000, CC BY 4.0, built by
`scripts/build-places.py`; exact name, or the largest place starting with a 9-letter cut name), see
`core/placeLookup.js`. Anything left sits near its province / state centre with a dashed ring, one circle
per station; **📍 Place on map** in its list lets a planner click where it is (kept per browser in
`trail-planner.station-places.v1`), and **Copy placed stations** copies them so they can be built into
`stationExtra.js`. The lookup is used by the map only; the nearest-shop fallback is unchanged.

## Manual ETA window override

The Unit Inspector has **Manual ETA Window Override** (rebuild network only): Auto, Today (0d), Tomorrow (+1d), Day +2,
Day +3 or 4d+ Watch. It is stored on the unit override as `etaWindowOverride` (shared, logged as kind `ETA`, kept in
the JSON bundle and the config hash). `TriageAllocator.allocate` replaces the unit's day offset with the chosen one
(the report's offset stays on the unit as `etaOffsetDaysReport`, and `etaOverride` marks it), so the unit moves to that
day in the triage filters, slot allocation, LRC day sections, Shop Calls and the lock summary. 4d+ Watch takes the
unit out of the slots even when it is at the shop. The arrival badge shows "✎ <day>" with the report ETA under it, and
LRC / CSV text says "(set by planner; report ETA …)". Reset to Auto clears it.

## Manual plan override (Service Pit / Heavy Bay)

The Unit Inspector's **Manual Plan Override (Pit / Bay)** (rebuild network only) sets `poolOverride` (`SERVICE` or
`HEAVY`) on the unit override. `allocate` uses it instead of the defect category for `isHeavyPool`, so the unit takes
that slot pool, gets the matching stage action (Stage on Service Track / Stage in Heavy Bay) and lands in LRC Section A
or B. The triage slot reads "(Heavy Bay ✎)". It is shared, kept in the bundle and logged as kind `PLAN`.

## Old Defect Notes card

A KPI card after Shift Compliance (rebuild network only) counts defect notes older than X days (trail-only hours
over X × 24, `isOldNote` in `core/filters.js`), with the FRA-overdue count beside it. X defaults to 30 and is edited in
the card's days box; it is kept per browser (`trail-planner.old-note-days.v1`), not shared. Clicking the card filters
the workbench (`activeKpiFilter: 'OLD_NOTES'`).

## Audit: train when committed and defect

The next-day check table (6. Audit) shows **Train When Committed** (and where the unit was) and **Defect / Notes** (the
LMS defect notification plus the shift note). `snapshotCommitments` keeps `train`, `where` and `defect` (≤ 300
characters) on each item, and `scoreCommitments` carries them onto each result as `commitTrain`, `commitWhere` and
`defect`, so they stay visible after the unit closes. Checks saved before this take the train from that day's lock and
the defect from today's report. The planner track record now sits under the check table. The CSV gains
TRAIN_WHEN_COMMITTED, LOCATION_WHEN_COMMITTED and DEFECT_NOTIFICATION.

## Compare 2 Reports: unit counts

In the rebuild network (not legacy) the Compare strip counts locomotives, with the note counts underneath:
**Newly Generated (Units)** = units new to the report, **Closed (Units)** = units cleared off the report, **Still on
Both Reports**, and **Net Delta (Units)**. The two "Unique Locos" cards are gone, and the tab count is new + cleared
units. The table still lists each note. Legacy mode keeps the original note-count strip.

## Shop Breakdown export (all shops, before the call)

Above the shop chips: **Copy all shops (rich HTML)**, **Download all shops (.html)**, **Download all shops (.csv)** and
**Copy "To:" (all shops)**. `buildBreakdownHtml` / `buildBreakdownCsvString` in `core/shopCalls.js` list every call
(WCT + KIR together) with its three sections, and for each unit: status, current location, train → destination, arrival,
plan and day, work type, FRA overdue, [COMMITTED], defect and planner note, plus km to the shop and shop-truck OK for the
vicinity list.

## Compare 2 Reports: closed v committed by shop

Under the Compare cards (rebuild only, `#compareShopPerf`), a table per shop of File A's commitments scored on
File B: committed, closed, at shop not closed, train late (not counted), missed and closed %, plus an "All shops"
row and a bar. It reads the next-day check that scored File A against File B (`checkForCompare`: same files, else
the check that ends on File B's report); with none, it says no commitments were recorded on File A's report.
Shops follow the call order (`shopRecordInOrder` with `CALL_REGIONS`).

## ⬇ Offline copy (header button)

`ui/offlineCopy.js`. Downloads the whole planner as `trail-only-planner-v<version>-offline.html`, one file that
opens from disk with no network (on file:// the app skips the shared-plan read and the update check). On the
hosted site it fetches the page as served (same login, not a KV call); opened from disk, it saves the page as it
was before the app drew anything (taken when the module loads, which `main.js` imports first). The copy holds
the app and the built-in Dec 02 sample, not this browser's plan or the shared plan: move those with
Shift Handoff (.json). Rebuild only.

## ⟲ History: roll back a sync (hosted)

Next to ⇅ Sync and ↺ Revert. Every Sync that changes the shared plan also saves it in a ring of 10 KV keys
`hist:<rev % 10>` (value `{ rev, savedAt, by, state }`, metadata `{ rev, savedAt, by, file, date, committed,
notes, overrides }` from `historySummary`). That is one more KV write per Sync and nothing else automatic.
Opening ⟲ History does one `GET api/state?history=1` (a KV list of `hist:`) and lists the kept syncs newest
first, the current one marked. **Restore** (`POST api/state?rollback=<rev>`, `rollbackTo` in `ui/sharedState.js`)
writes that plan back as a new revision (so other planners get it on their next Sync), saves it in the ring and
logs a `ROLLBACK` entry; a restore can be undone from the same list. It is refused while the window has unsynced
changes (Sync or ↺ Revert first). `ui/syncHistory.js` draws the list. The ring was 5 keys before v1.5.67; syncs
saved then (`hist:<rev % 5>`) stay listed and restorable until newer syncs overwrite their slots.
