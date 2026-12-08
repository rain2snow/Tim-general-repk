# Locomotive Maintenance Dispatch

CN / IC fleet dispatch console: low/mid-HP captive-plan balance by location, dead-unit shop routing,
inspection swaps, re-task suggestions and a dispatcher worklist, all on one map.

This is a modular rebuild of the single-file `dispatch.html` from the locomotive planning project
(kept unchanged in [`reference/dispatch.original.html`](reference/dispatch.original.html)). The build
still produces **one self-contained HTML file** that you can open from disk or email, as before.

## Quick start

```bash
npm install
npm run dev        # local dev server with hot reload
npm run build      # -> dist/index.html (single file, data + JS + CSS inlined)
npm test           # unit tests (engine, planning, exports); pinned to UTC in vite.config.js
npm run test:e2e   # builds, then parity against the original + feature scripts, in headless Chromium
                   # (Playwright is a dev dependency; on Windows the scripts use the installed Edge,
                   #  E2E_CHANNEL overrides)
```

To refresh the built-in snapshot from a new STP export (same engine the browser uses):

```bash
npm run analyze -- ~/Downloads/STP_Locomotives.csv   # rewrites data/snapshot.json
npm test && npm run test:e2e                          # sanity + parity on the new data
npm run build
```

The built-in snapshot is currently the STP export of **2026-11-11**. Unit tests with exact
expected values are pinned to a frozen copy of the 2026-09-23 snapshot
(`tests/fixtures/snapshot-2026-09-23.json`), so refreshing the data doesn't change them.
`tests/unit/current-snapshot.test.js` checks whichever snapshot is baked in:

* the engine reproduces it,
* it covers every plan location,
* the hub model reconciles.

The e2e parity test runs the original console on the *current* snapshot (its embedded data swapped
in), so it compares code rather than data.

Users can still load a newer export at runtime with **⇅ Data & handoff → Update snapshot**. Analysis runs in the browser. On the hosted console the analysed export is also saved for everyone (see [Shared snapshot](#shared-snapshot-hosted-console)).

## Layout

```
data/                       reference data + baked snapshot (JSON, extracted from the original)
  static-plan.json            captive plan: 237 locations, requirements by day, trains, shops
  base2home.json              train base -> home terminal
  base2home-multi.json        colliding train bases -> candidate homes
  lcs-fleet.json              LCS-equipped units
  snapshot.json               analysed snapshot shown on open
  cn-network.json             CN rail network extracted from CN's weight-limitations map (230 lines)
  hubs.json                   hubs (repair shops) and the zones each one handles
src/
  core/                     pure logic: no DOM, runs in Node and the browser
    analyze.js                STP rows -> stations / dead / deadhead / fleet model
    pools.js, demand.js       shared-job pools; day-of-week demand basis
    network.js                CN network lines, capacity classes, distance-to-network
    hubs.js                   hub-and-line-point model: hub assignment, tactical cover, strategic transfers
    planEdit.js               captive-plan editing: derivations, day-of-week, train re-homing, diff
    planning.js               donors, re-task candidates, loco index
    queue.js                  console action queue
    priorities.js             ranked priorities + best fix, plan-edit lines, turnover text
    changes.js                shared dispatcher state: diff / apply per-key ops, change-log lines (browser + server)
    actionsRequired.js        Actions Required worklists + CSV
    balance.js                dashboard KPIs, region/zone tree + CSV
    fleet.js, offplan.js      fleet status partition; off-plan train assignments
    store.js                  dispatcher plans (localStorage) + plan state
    csv.js, dates.js, keys.js, families.js, geo.js, search.js, html.js, constants.js
    index.js                  public engine API
  ui/                       rendering + interaction
    app.js                    composition root: wires modules once, re-renders on data change
    state.js, dom.js          shared state + event bus; DOM helpers
    map/                      Leaflet map, basemap probing, popups
    console/                  layer toggles, tiles/counts, demand toggle, queue, ★ Priorities, panels
    shift.js, shiftStore.js   start-shift gate, shift chip, handover / turnover, per-browser shift settings
    turnoverStore.js          the last 5 turnovers: this browser, and api/turnovers when hosted
    sharedState.js            hosted sync of dispatcher changes; this browser's change log
    changeLog.js              Fleet tab Change log panel
    views/                    navigation, dashboard/, fleet, actions required, off-plan
    search.js, loader.js      loco search; STP CSV upload
  styles/                   original stylesheet split by feature (import order = cascade order)
  main.js                   entry: styles + data -> startApp()
functions/                  Cloudflare Pages Functions (hosted console): login, api/snapshot, api/state, api/log, api/turnovers
scripts/analyze-csv.mjs     CLI re-bake of data/snapshot.json
scripts/network/            PDF -> data/cn-network.json build (Python) + corridor names
tests/unit/                 Vitest: engine regression against the real snapshot + rules + planning
tests/e2e/parity.mjs        Playwright: original vs rebuilt, every view, popups, exports, uploads
tests/e2e/*.mjs             Playwright feature scripts (plan editor, theme, assign, handoff, ops, swaps, shift, mobile,
                            shared, shared-state); pages.mjs runs the Pages Functions over an in-memory KV
```

**Dependency direction:** `ui -> core`, never the reverse. Everything in `core/` is testable without
a browser. UI modules talk through `state.js` (`app` + `on/emit('plans')`), not globals.

## How status is read

* **Requirement** is the shared-job-adjusted unit count, including active M schedules and excluding
  HHP, CALF and slugs. It is peak by default, or a single day when the day-of-week toggle is on.
* **On hand** counts Available units under 4000 hp, excluding YBU/HBU slugs. A captive unit out on
  its train counts at its home terminal.
* **Shared pools**: stations linked by shared jobs are combined. The deficit or surplus is shown once,
  at the pool's primary station.
* **Dead** means LD / DM / DIT (low/mid HP only), routed to the assigned shop or the nearest one.
  **Deadhead** means DH units with their destination and ETA.

## Light / dark mode

The sun/moon button in the header switches between **light** (the default) and **dark**. The choice
is remembered in this browser. A small script in `index.html` applies it before the first paint,
so the page never flashes the wrong theme.

How it's built:

* **Colours come from tokens.** Every colour in the stylesheets goes through tokens in
  `src/styles/tokens.css`, and light mode is a second token set (`:root[data-theme="light"]`).
  * The dark values are the original colours, so dark mode is pixel-identical to before. The only
    exceptions are native checkboxes, which now follow the theme.
  * The light palette is cool grey, with deeper status colours so they meet text contrast on white.
* **HTML built in JS uses the same variables.** Popups, KPI cards and badges take their colours
  from `THEME`, with tints written as `color-mix()`.
* **Map shapes keep their bright hex colours**, which read on both basemaps.
  * The CN network lines and the inbound-deadhead routes get deeper strokes in light mode.
  * The basemap swaps between Esri Dark Gray and Light Gray with the theme.

`tests/e2e/theme.mjs` checks the toggle, its labels, persistence, applying before first paint, and
the switch back.

## Session handoff (export / import everything)

**⇅ Data & handoff** in the header opens one dialog for both data and handoffs.

On the hosted console every change is already saved for everyone (see
[Shared dispatcher state and change log](#shared-dispatcher-state-and-change-log)). There a session
file is for an offline handoff or a backup, and the dialog shows the sync status above the export.

**Update snapshot.** Drop a new STP export here, as before. An uploaded snapshot is now saved in
this browser, so it survives a reload. The dialog shows where the current snapshot came from
(built in, uploaded, imported or shared) and offers to go back to the built-in one.

**Export session file** writes everything you've changed into one JSON file. It's versioned
(`kind: "session"`), and you can add your name and a note.

| In the file | Detail |
|---|---|
| Captive-plan edits | including train re-homing |
| Manual locomotive assignments | |
| Planned deadheads and consists | merge keeps each unit in one consist (theirs win) |
| Swap plans | merge keeps each unit in one plan (theirs win) |
| Action plans and resolved flags | console queue, Actions Required, hub transfers |
| Settings | theme and demand day |
| Snapshot | optional, on by default; stored losslessly |

**Import session file** shows a preview first: who exported it, when, the note, and what it
contains. It warns if the snapshot is older than yours. Then pick one:

* **Replace** — take that session exactly. Use this for a handoff.
* **Merge** — keep your assignments, deadheads, consists, swap plans and action plans, add theirs (theirs win on conflicts), and
  use their plan and snapshot if they have them.

On the hosted console an import applies for everyone: the preview says so and the button reads
**Apply for everyone**. Theme, demand day and the file's snapshot still apply to your browser only.

After applying, the whole console re-analyses, and everything persists across reloads, except the
demand day: like the toggle itself, it applies to the current visit. A file that isn't a session (for example a captive-plan export) is rejected with a
message saying where it belongs.

The format lives in `src/core/session.js`. It's covered by `tests/unit/session.test.js` (round
trip, lossless snapshot, replace/merge, validation) and by `tests/e2e/handoff.mjs`. That test
passes a session between two separate browsers: dispatcher A changes everything and exports;
dispatcher B imports, gets A's exact state, reloads, then merges.

## Manual locomotive assignments (at the terminal)

Open any terminal on the map and choose its **Assign** tab. It lists every unit counted toward
that terminal and how it got there: train home, sitting here, on the road, or manual.

* **Assign here.** Type a loco ID (the field autocompletes and checks status and location as you
  type) and add an optional note. This overrides the unit's train-based home: the unit counts
  toward this terminal, "on the road" if it is elsewhere. Only Available units under 4000 hp
  count, as everywhere else; any other unit is accepted but shown as "not counted".
* **Release** takes a unit out of the count at every terminal, including where it physically sits.
* **Undo** returns the unit to its automatic assignment.

Each change re-runs the analysis, so balances, hubs, the action queue and the dashboard update.
The popup then reopens on the Assign tab. Assignments are saved in this browser, and the header
shows an **N manual** chip. The Fleet tab's **Manual assignments** panel lists every override,
with status, location, target, whether it counts, note and time, plus Undo, Export CSV and
Clear all.

In the engine these are passed as `analyze(…, { assign: { locoId: stationKey | '' } })`; the
fleet record carries `manual`. They're covered by `tests/unit/assign.test.js` and the browser
flow in `tests/e2e/assign.mjs`.

## Manual deadheads and consists

Two more tabs on every terminal popup, next to **Assign**.

**Consists.** Build a locomotive consist by pairing units. Type loco IDs lead first (the field
autocompletes and warns about status and location). Reorder with ★ (make lead) and ◀, remove
with ✕. Give it an optional name and note, and optionally tie it to one of the terminal's jobs.

* Consist units count toward that terminal. They are on the road if they sit elsewhere, and
  only Available units under 4000 hp count, as everywhere else.
* A consist tied to a job puts its units on that job in the Trains tab, lead first. They fill
  the job's required types before any other unit.
* Each card shows the units, an approximate total HP (by model) and warnings: units at different
  locations, units not Available, a slug without a powered unit, a slug leading, or a unit
  missing from the snapshot.
* A unit belongs to one consist at a time; adding it to another moves it.
* **Edit**, **Deadhead…** and **Dissolve** are on each card.

**Deadhead.** Plan a move of one unit, or a whole consist at this terminal, to another terminal,
with an optional ETA and note. A planned deadhead:

* counts the unit at its destination (on the road until it arrives) and takes it off its origin;
* appears in the destination's Inbound tab and on the map as a dashed line, tagged manual;
* replaces any deadhead in the STP export for that unit.

Deadheading a consist moves the consist with it: it is now listed at the destination and is no
longer tied to a job. The tab also lists moves leaving and arriving here, each with **Cancel**.

Precedence for where a unit counts: planned deadhead, then manual assignment, then consist, then
its train-based home. Every change re-analyses the console and is saved in this browser. The
header chip counts all manual changes. The Fleet tab adds **Planned deadheads** and **Consists**
panels (Cancel / Dissolve, Export CSV, Cancel all / Dissolve all). Both are part of the session
handoff file.

In the engine: `analyze(…, { deadheads: { locoId: { to, eta, note } }, consists: [{ id, name, k,
job, units, note }] })`. Fleet records carry `dhTo` / `consist`, manual deadhead records carry
`manual`, and stations with consists get a `consists` summary. Without any, the output is
byte-identical to before. Covered by `tests/unit/ops.test.js` and `tests/e2e/ops.mjs`.

## Swap plans (hub ↔ line point)

A swap exchanges units between a line point and its hub's shop terminal. Units due for
inspection go from the line point to the shop, and fit units come back, so the line point keeps its power
while the shop gets the work.

Each hub's **shop terminal** is the yard its shop works from. That is the nearest station with a
captive requirement within 60 km of the shop, for example MacMillan → TORMACYAR and Walker →
EDMONTON. Chicago has two: Kirk Yard and Markham.

**Where to start one**

* **⇄ Plan swap** on an inspection action in the Tactical queue. It isn't offered at the shop
  terminal itself.
* **+ New swap** in a hub group's **Swap plans** list.
* **⇄ Plan a swap…** in a terminal popup's Deadhead tab. From a line point this plans with its hub
  shop; from a shop terminal it plans with one of its line points.
* **+ New swap plan** in the Fleet tab.

**The editor**

* Pick the hub, the line point and the hub terminal.
* **Auto-fill** sends every unit due for inspection at the line point. It brings back the same number
  of fit replacements from the hub terminal: Available, under 4000 hp, and with no inspection
  due within 7 days. Units of the same family are picked first.
* Units already in another plan, a manual deadhead or a consist are skipped. They are shown as
  "in use" in the candidate lists.
* Adjust either side from the candidate lists or by typing an ID. Each unit shows its inspection
  status.
* A live summary shows the net effect on the line point ("even swap", or ±N), approximate HP each
  way, and warnings:
  * the line point loses power;
  * a unit isn't where the plan expects it;
  * a replacement isn't fit, or its family differs;
  * a unit is missing from the snapshot.

**When saved**

* Every unit becomes a planned deadhead to the other end, tagged with the plan ID (W1, W2, …).
  It counts at its destination, appears in that terminal's Inbound tab as "swap W1", and is drawn
  on the map.
* A manual deadhead for the same unit still wins.
* Saving takes the units out of any other swap plan and any manual deadhead.
* The queue shows **⇄ In swap W1** on the inspection action, and the hub group lists its plans
  with their net effect.
* The Fleet tab's **Swap plans** panel has Edit, Cancel, Export CSV and Cancel all.
* Plans are saved in this browser, counted on the header chip, and included in the session
  handoff file.

The logic is DOM-free in `src/core/swaps.js` (`hubTerminals`, `suggestSwap`, `swapCandidates`,
`swapSummary`, `swapDeadheads`). It's covered by `tests/unit/swaps.test.js` and by
`tests/e2e/swaps.mjs`, which plans a swap from the queue, edits it, checks the counts, tags,
popup, Fleet tab, reload and handoff, then cancels it.

## Captive Plan tab (editable)

The **Captive Plan** tab lists all 237 plan locations, with search, a region filter and an "edited
only" toggle. Selecting a location opens an editor where you can change:

* its **jobs / trains**: the train IDs, plus the units each job needs by type (e.g. `2× GP9/GP38`).
  The location's requirement and its by-type breakdown are *derived* from the jobs, as in the
  source plan.
* the **requirement by day** (Sun–Sat). When the requirement changes, every day shifts by the
  same amount, so the busiest day keeps matching the requirement.
* **region, zone, captive-jobs count and coordinates.**

You can also **add new locations**. Warnings cover a busiest day that doesn't match the
requirement, missing coordinates, and train IDs already used at another location.

Edits build up as a **draft** until you press **Apply to console**. That re-runs the analysis on the
current snapshot, so the Console, Dashboard, hubs, actions and map all update. It also saves the
plan in this browser, and the header shows an **Edited plan** chip.

* **Export JSON** downloads the plan. Replace `data/static-plan.json` with it to make it the
  built-in plan for everyone.
* **Import JSON** loads a plan into the draft for review.
* **Reset to built-in** discards all edits.

How it works:

* **Train IDs home units.** A unit on a train is homed by its train base (the ID minus its last
  character: `L580311` → `L58031`). Adding a train ID to a location homes that train there, and
  removing one releases it. This is recorded in the plan as `meta.base2home_overrides`, and
  `analyze()` applies it, so an exported plan carries its own re-homing everywhere (app, CLI, build).
  Placeholder jobs such as `HUMP0` or `SPARE0` don't home anything. Shared jobs counted at another
  terminal are shown read-only.
* **Re-analysis is lossless.** Each fleet record in the snapshot keeps the raw STP fields the
  engine reads (`stp`), so `rowsFromFleet()` rebuilds the export exactly. Re-analysing the
  unedited plan reproduces the baked snapshot byte-for-byte (unit-tested). A CSV loaded with
  **Update snapshot** is analysed against the active (edited) plan.

`tests/unit/planEdit.test.js` covers the derivations, re-homing and re-analysis.
`tests/e2e/plan-editor.mjs` drives the whole flow in a browser: edit, apply, console updates,
export, reload persistence and reset.

## Hub-and-line-point dispatch

Dispatching is organised around **hubs, which are the repair shops**. Each hub handles the plan zones
it sits in. `data/hubs.json` is editable and sets which shops form each hub and which zones it owns:

* Co-located shops form one hub: Symington and Transcona in Winnipeg, Kirk Yard and Woodcrest in Chicago.
* A hub always owns the zone its shop sits in.
* A zone owned by two hubs is split by the nearest shop. This applies to LAKE (Duluth / Stevens
  Point) and IOWA (Chicago / Waterloo).
* Stations with no zone go to the nearest hub.

`src/core/hubs.js` builds the model, counting shared pools once at their primary station. The
console **Action queue** has two modes:

* **Tactical (by hub).** A collapsible **Region (East / West / South) → Hub → actions** tree. Each hub
  sits in one region, set by `region` in `hubs.json` or by the majority region of its stations.
  * Regions open expanded and hubs open folded, so the queue starts as an overview. Each hub
    header shows its status and its short / overdue / dead counts. Expand a hub to work its actions.
  * Choosing a type filter (Route / Station / Re-task) opens the matching hubs.
  * Within a region, hubs that can't cover themselves come first, then hubs with overdue
    inspections. Each action carries a hub-level
  instruction:
  * Shortages: an *allocated* in-hub cover, such as "Cover in hub: 2 from SMITH (SD40)". Each
    donor's spare units are drawn down only once. Any remainder is marked *escalated to Strategic*.
  * Inspections (overdue or due within 3 days): swap the unit into the hub's shop.
  * Dead units: noted with whether their assigned shop is in this hub.
  * Re-tasks: on-site, with no movement needed.
* **Strategic (system).** The system balance (units short, covered in hub, needing transfer, spare)
  and a balance row per hub after it covers itself. It also shows shop load (units in shop plus
  dead units inbound) and suggested **transfers between hubs**, from residual surplus to residual
  deficit, nearest first. Transfers take a plan and a resolved flag like any other action.

The two modes always reconcile: the units the tactical plan leaves uncovered equal the strategic
deficit. Both follow the day-of-week demand toggle. `tests/unit/hubs.test.js` covers assignment,
pool handling, cover allocation, reconciliation, and transfers.

## Priorities, map attention and shift turnover

The console's right panel opens on **★ Priorities**: every tactical action plus the strategic
transfers, ranked, each with a plain reason and a **Best fix**. "Queue by hub" is the original queue.
The logic is `core/priorities.js` (pure, unit-tested); the panel and map badges are
`ui/console/priorities.js`; the shift chip and turnover are `ui/shift.js`.

* **Tiers.**
  * **Act now:** 0 on hand, a shortage the hub can't cover, a hub no other hub can supply, or an
    overdue inspection.
  * **Today:** a shortage the hub can cover, a re-task, a dead unit to route, a hub transfer, or an
    inspection due within 2 days (`DUE_TODAY_DAYS`).
  * **Plan ahead:** a later inspection, or a shared-pool member (its pool's shortage sits on the
    primary's card).
* **Best fix, one click.** Fixes go through the app's own events and action-plan store, so they are
  saved, counted in the "N manual" chip and carried in the handoff file like any other change.
  * A shortage covered in hub deadheads named units: at each donor in the hub cover plan, spares of
    the needed family first. A unit is never proposed twice, nor one already deadheaded or
    assigned. A confirm step lets the dispatcher untick units and add an ETA and train.
  * A re-task assigns the unit where it sits.
  * An inspection opens the swap editor with the unit going to the shop.
  * A dead unit or a hub transfer takes a logged plan.

  Each card also has **Map**, **Adjust plan** (opens the location in the Captive Plan editor),
  **Note** and **✓ Done**. Notes and done flags are the usual action plans (`short:`, `insp:`,
  `retask:`, `dead:`, `xfer:` keys), so they show in the queue and Actions Required too.
* **My desk** filters the panel to the network, a region or one hub.
* **Attention on map.** A badge per hub shows its open count, coloured by its most urgent tier;
  clicking it filters to that hub. Act-now locations pulse. The toggle sits top right on the map.
* The panel footer lists the **captive plan edits in effect** against the built-in plan.
* **Start-shift gate.** The console opens behind a full-screen page. Nothing can be viewed or changed
  until the dispatcher types a name and clicks **Start shift**, so every change is logged and shared
  under a name. The name box starts empty, so the next dispatcher can't take over the last one's name
  by accident. The page lists the last 5 turnovers, newest open, each with **Download .txt**. Ending a
  shift, with or without a handover, returns to it.
* **Shift turnover.** During a shift the header chip shows the name and **Hand over**.
  * The handover text lists the network state, the moves made this shift, items marked done, items
    in progress with their notes, Act-now items nobody has addressed (first 15), the plan edits and
    the dispatcher's note.
  * The moves are the change-log entries since the shift started, so cancellations, releases, note
    edits and done flags are in it too. On the hosted console they come from every dispatcher, and
    another dispatcher's carry their name. Opened from disk they are this browser's.
  * **Copy text** puts it on the clipboard for email or Teams.
  * **Export turnover (.txt) & end shift** downloads the text as `turnover_2026-12-07_1944_T.-Chung.txt`
    (Windows line endings) and saves it in the app: the last 5 are kept (`core/turnovers.js`). Opened
    from disk they live in this browser (`cn-dispatch.turnovers.v1`). On the hosted console they are
    also saved on the server (`api/turnovers`), so the next dispatcher sees them from any computer. One
    saved while the server was unreachable is sent the next time the list loads.
  * The next dispatcher sees the newest turnover at the top of ★ Priorities until they click **Got it**.
  * The session file (⇅ Data & handoff) is still the way to carry the dispatcher state to a console
    opened from disk elsewhere. One imported with a turnover in its `note` shows it at the top of
    ★ Priorities too.

Per-browser keys (not in the handoff file): `cn-dispatch.shift.v1` (open shift),
`cn-dispatch.turnover-in.v1` (received turnover), `cn-dispatch.desk.v1`,
`cn-dispatch.prio-pane.v1`, `cn-dispatch.map-attention.v1`, `cn-dispatch.last-by`
(`ui/shiftStore.js`), and `cn-dispatch.turnovers.v1` (saved turnovers, `ui/turnoverStore.js`). Below 1400 px wide the header colour legend is hidden to make room for the
shift chip; the Map layers list keys the same symbols.

Tests: `tests/unit/priorities.test.js` (tiers, cover units, plan state, plan edits, turnover text),
`tests/unit/turnovers.test.js` (last 5, idempotent add, validation, file name, `api/turnovers`) and
`tests/e2e/shift.mjs` (the gate, every fix, desk filter, badges, plan jump, .txt handover, the next
dispatcher on the same computer, last 5 kept, a session import in another browser). Every other e2e
script opens with a shift already started (`onShift` in `tests/e2e/launch.mjs`). `parity.mjs` opens on the Queue tab with badges off (both noted there).

## Phones and tablets

The console works by touch from about 360 px wide up to 1160 px (phones in either orientation and
tablets). Above 1160 px the desktop three-panel layout is unchanged. The rules live in
`src/styles/mobile.css`, which loads last.

* **Header**: the CN mark, the loco search, Start shift / Hand over, ⇅ (Data & handoff) and the
  theme toggle on one row. Below them the view switcher scrolls sideways. The snapshot date chip and
  the header legend are hidden; the Map layers list keys the same symbols.
* **Console**: the map fills the screen. A bottom bar switches **Board / Map / Actions**. On a phone
  the Board (network status, layers) or Actions (★ Priorities, queue) panel covers the map; from
  721 px it opens as a side sheet with the map still beside it.
* **Map**: hub attention badges show only the count on phones, so neighbouring hubs don't pile up.
  Station popups size to the screen, and their detail tabs scroll inside the popup.
* **Dashboard**: the balance bar column is dropped on phones (Net shows the same number) so
  location names keep their room.
* **Captive Plan**: the location table scrolls sideways inside its card; the editor sits below it.
* **Dialogs** (Hand over, Data & handoff, swap editor) open as bottom sheets on phones.
  Text inputs use 16 px type so iOS does not zoom in on focus. The start-shift gate fills the screen.
* Tap targets are at least 32 px, most 36 to 44 px.

`tests/e2e/mobile.mjs` checks an iPhone 13 (portrait and landscape) and an iPad: no sideways page
scroll in any view, compact header, full-width panels, a station popup that opens by tap and fits,
and a dashboard region that expands by tap.

## Shared snapshot (hosted console)

On the hosted console (Cloudflare Pages) an STP upload is saved on the server as well as in the
browser, so everyone who signs in gets it.

* **Upload**: the analysed snapshot goes to `PUT api/snapshot` (`functions/api/snapshot.js`), which
  keeps one copy, `{ source, savedAt, meta, fleet }`, under the key `snapshot` in the KV namespace
  bound as `DISPATCH_KV`. The last upload wins. The dialog says "shared with everyone", or warns
  that only this browser has it when the save fails.
* **Open**: the console fetches the shared copy before it starts (5 s at most). The newest of the
  shared, the browser's own and the built-in snapshot is used; on a tie shared beats the browser's
  copy, which beats built-in. A browser copy that lost is cleared.
* **Use the built-in snapshot** deletes the shared copy too, so it is for everyone.
* A snapshot inside an imported session file stays in the browser that imported it. The dispatcher
  changes in the file are shared (see the next section). Opened from disk or emailed there is no
  server, and the console works as before.
* An upload and a revert are written to the change log.
* The login middleware covers `api/snapshot`. KV is eventually consistent, so another region can
  see the previous copy for up to about a minute.

**Setup, once:** in the Cloudflare dashboard create a KV namespace (Storage & Databases → KV), then
in the Pages project go to Settings → Bindings → Add → KV namespace, name it `DISPATCH_KV`, pick
the namespace, and redeploy. Without the binding the API answers 503 and uploads stay in the
uploader's browser.

`tests/e2e/shared.mjs` runs the real middleware and function in Node over an in-memory KV: one
browser uploads, a second one gets it on reload, a revert clears it for everyone, and the API
refuses a request without the login.

## Shared dispatcher state and change log

On the hosted console every dispatcher change is saved on the server for everyone who signs in:
captive-plan edits, manual assignments, deadheads, consists, swap plans, action-plan notes and done
flags. Theme, demand day, the shift and the desk filter stay per browser. Every change is also
written to a change log: who, when and what.

**How a change travels.** About 1.2 s after anything changes, `ui/sharedState.js` compares the
shared part of the session with the last copy it synced. A burst of typing counts as one change.
A sync starts at most 5 s after the first change of a burst.

1. Each changed key becomes an op, `{ coll, key, value }` (`core/changes.js`). For example, a
   new assignment of 5432 is `{ coll: 'assignments', key: '5432', value: { k, note, at } }`, and
   `value: null` deletes. The plan is one op.
2. The ops' lines go into this browser's change log (`cn-dispatch.change-log.v1`, the last 5,000
   entries). This happens on the hosted console and opened from disk.
3. Hosted, the browser sends `PATCH api/state { by, ops, lines }`. The function applies the ops
   with the same `core/changes.js`, bumps `rev` and stores one log entry.
4. The answer carries the whole state. Changes from other dispatchers are merged under this
   browser's unsent ones and shown.

Every mutation path goes through this diff: popups, the queue, ★ Priorities fixes, the plan editor,
session imports, Clear all. None of them calls the sync itself.

**Getting other dispatchers' changes.** The console asks `GET api/state?since=<rev>` every 30 s
and when the tab comes back into view. The server answers 204 when nothing changed. A change that
arrives while you type in a text field, or while a dialog or map popup is open, waits until you
finish. A captive-plan change also waits while the plan editor has unapplied edits. The view you
are on stays open.

**Opening the console.** The console fetches the shared state together with the shared snapshot,
5 s at most for both. The shared state wins over the browser's copy. Changes this browser made
that never reached the server are kept and sent: the browser keeps its last synced copy
(`cn-dispatch.sync-base.v1`). A change made just before a reload or while offline is not lost. The
first browser to open the upgraded console with nothing shared sends its own changes as the start.

**Status.** **⇅ Data & handoff** shows "Changes shared with everyone · last sync 10:42". When the
server can't be reached it warns, the ⇅ button gets an amber dot, and changes stay in the browser
and are sent on the next poll. Opened from disk there is no server, the console behaves as before,
and the local change log still records every change.

**Who.** A change is credited to the open shift's name. The start-shift gate means there always is
one; a change logged after a shift ended goes to the last name used in this browser.

**Change log panel.** The Fleet tab's **Change log** panel lists time, who and the change, newest
first. Filter by day (empty: yesterday and today) and by dispatcher, and **Export CSV**. Hosted, it
reads `api/log` (everyone). Opened from disk, or when the server can't be reached, it shows this
browser's log. The shift turnover's moves come from the same log.

Example lines: "Assigned 5432 to EDMONTON, AB · cover A461", "Released 5432", "Undid assignment of
5432", "Deadhead 5432, 5433 → HINTON, AB ETA 12/08 06:00", "Cancelled deadhead 5432", "Swap plan
W2: …", "Dissolved consist C1", "Plan note on shortage at EDMONTON, AB: send 2 SD40", "Marked done:
inspection of 5432 at HINTON, AB", "Captive plan edited (1 location: BRANTFORD, ON changed)",
"Captive plan reset to built-in", "Snapshot 2026-12-01 uploaded (2,397 units)".

**Storage (KV binding `DISPATCH_KV`, the same namespace as the snapshot).**

| Key | Contents |
|---|---|
| `state` | `{ rev, savedAt, by, state }`, metadata `{ rev }` so `?since` needs no parse. `state` = `{ plan, assignments, deadheads, consists, swaps, actionPlans }`, every collection keyed (consists and swaps by id) |
| `log:<ISO time>:<rev>:<id>` | `{ at, by, rev, lines }`, one key per change, never rewritten. Kept in the key's metadata when it fits in 1 KB, so a day's log is one list call |
| `turnovers` | `[{ by, start, end, text }]`, the last 5 shift turnovers, newest first. `GET api/turnovers` lists them, `POST` adds one (posting it again changes nothing; 400 when malformed). One write per handover |

`GET api/log?from=YYYY-MM-DD&to=YYYY-MM-DD` lists the log by UTC day (default yesterday and today,
31 days at most). The login middleware covers both functions. A PATCH with an unknown collection or
a malformed op gets 400, and a body over 512 KB gets 413.

**Limits.**

* KV has no compare-and-swap. Two PATCHes at the same instant can lose one op. Ops are per key
  (one unit, one consist, one note), so the window is small. Two dispatchers editing the same key
  between polls: the later save wins.
* Two dispatchers who create a consist or swap plan between polls can pick the same id (C3, W3).
  The later save replaces the earlier one.
* KV is eventually consistent: another region can see an older state for up to about a minute.
* The Workers Free plan allows 1,000 KV writes and 1,000 list operations a day. Each sync is 2
  writes (the state and its log entry). Opening the Change log panel or a handover costs one list
  per UTC day shown, cached for a minute. A busy team that reaches the limit needs Workers Paid.
* A PATCH costs about 2 ms of CPU on a 200 KB state (measured in Node), within the free plan's
  10 ms.

**Setup.** Nothing beyond the [shared snapshot](#shared-snapshot-hosted-console) setup: the same
`DISPATCH_KV` binding.

Tests: `tests/unit/changes.test.js` (shape round trip, diff and apply, idempotent apply,
validation, log lines), `tests/unit/stateApi.test.js` (both functions over an in-memory KV: revs,
204, two writes per change, log-only PATCH, metadata and value entries, paging, bad input) and
`tests/e2e/shared-state.mjs`. In that script dispatcher A assigns, deadheads, types a queue note and
edits the plan. Dispatcher B, in a second browser, gets it all on load, then A's next changes from the
poll without reloading. B's change reaches A, both change logs and A's turnover show who did what,
a session import propagates, and a change made just before a reload is still sent.

## CN rail network layer

The **CN rail network** map layer is extracted from CN's own *Weight Limitations System Map* (rev. 7/2016),
kept in [`reference/cn-weight-limitations-system-map-2016-07.pdf`](reference/cn-weight-limitations-system-map-2016-07.pdf).
The PDF is vector, so `scripts/network/build_cn_network.py` reads its line work directly:

1. **Extract** the rail strokes. Each stroke's legend colour gives its maximum gross weight class:
   286k, 272k, 268k, 263k, under 263k, or CN track rights on other railroads.
2. **Georeference** the drawing: Lambert conformal conic + affine, a cubic correction, then a
   thin-plate warp. The fit matches plan stations to the drawn lines, with four anchors in sparse
   areas. On 20 well-surveyed cities that are *not* used in the fit, the median error is 2.0 km
   (max 10.6 km), about the width of a drawn line on the source map.
3. **Zoom insets.** Most of the insets are schematic diagrams, so an inset is used only if its
   stations fit and its lines meet the main map where they leave the circle. Today that is
   Vancouver and Quebec.
4. **Chain, simplify, and name.** Each line gets a corridor name, from
   `scripts/network/corridors.json`.

The result, `data/cn-network.json`, has 230 lines covering about 30,700 route-km. On the map,
heavier lines are brighter and solid, and lower weight limits are dashed. Hovering a segment shows its
corridor and weight limit. The legend under the layer toggle shows route-km per class.

To rebuild after a new edition of the map:
`pip install pymupdf scipy numpy`, then
`python3 scripts/network/build_cn_network.py <map.pdf> data/static-plan.json scripts/network/corridors.json data/cn-network.json`.

Some plan terminals sit off the 2016 network on purpose. For example, Kitchener's Guelph sub was not
CN-operated then. `tests/unit/network.test.js` checks the source and accuracy metadata, the capacity
classes, total route-km, proximity to plan terminals, that every shop is reached, and that the
network runs through 11 key cities.

## Verification

* `tests/unit/analyze.snapshot.test.js` rebuilds an STP export from the baked snapshot and checks
  the engine reproduces all 237 station balances, rosters, trains, pools, dead and deadhead
  routing, and home assignments exactly, for peak and each day of the week.
* `tests/e2e/parity.mjs` compares the original and rebuilt pages: 19 counters, all 179 popups,
  8 KPI drill-downs, the fully expanded balance tree, 12 fleet drill-downs, Actions Required,
  both CSV exports (byte-for-byte), 7 demand days, plan entry, and the CSV upload path.

## Behaviour changes vs the original

These are deliberate fixes, and the parity test asserts them:

1. **Re-task actions appear in the console queue on load.** The original computed them in a later
   `<script>` than its first render, so they only showed up after changing the demand day.
2. **Console queue flags refresh** (✓ DONE / ● PLAN) when a plan is resolved in Actions Required.
   The original's refresh could not reach the queue renderer, which was nested inside `boot()`.
3. **Off-plan tables list in-service (LN) units first**, as intended. The original's
   `opOrder[op] || 9` treated LN's order `0` as missing.
4. Station popups read the plan-in-place state when opened, so they are never stale. Typing a plan
   in the console queue keeps focus through the auto-refresh.
5. The rail corridor layer draws CN's network extracted from its weight-limitations system map
   (with weight capacity), instead of the original's nearest-neighbour links between stations.
6. Station popups are wide (up to 620 px, never wider than the screen). They have a fixed summary
   (balance band and key stats) and tabs for Trains, Units here (grouped by status, all units
   listed), In shop, Inspections, On the road, Inbound and Shared. Each tab scrolls in a capped area,
   and the last tab used is remembered. The parity test checks that every word and number of each
   original popup is still present.
7. The console action queue is organised hub-and-line-point (Tactical by hub / Strategic system view)
   instead of one flat list; every original action is still there, with an added hub-level hint.
8. Leaflet is bundled from npm instead of loaded from a CDN, so the file works offline. Map tiles
   still need a network connection, and the console works without them.
