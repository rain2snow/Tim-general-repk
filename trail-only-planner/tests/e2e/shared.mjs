/**
 * Hosted planner: dist served behind the real Pages Functions (login, api/state, api/activity) over an
 * in-memory KV. Two planners, Ann and Bo, in separate browsers: the first one seeds the shared plan,
 * commitments and notes reach the other with the right name, edits to different units merge, and the
 * accountability log holds both. Nothing reaches the shared store until a planner presses Sync.
 *
 *   node tests/e2e/shared.mjs [screenshot-dir]
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, asPlanner } from './launch.mjs';
import { startPages, LOGIN } from './pages.mjs';
import { nextDayCsv } from './fixtures.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.error('  ✗ ' + msg); } else console.log('  ✓ ' + msg); };

const pages = await startPages(root);
const browser = await launch();
const errors = [];

// without the login the site is closed
check((await fetch(pages.origin)).status === 401, 'the site asks for a login');

async function planner(name) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: shots ? 2 : 1, httpCredentials: LOGIN });
  await asPlanner(ctx, name);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  page.apiCalls = [];
  page.on('request', (r) => { if (/\/api\//.test(r.url())) page.apiCalls.push(`${r.method()} ${new URL(r.url()).pathname}`); });
  await page.goto(pages.origin);
  await page.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent !== '0');
  await page.click('.view-tab[data-view="explorer"]');
  return page;
}
const sync = async (p) => { await p.evaluate(() => window.trailPlanner.flushNow()); await p.click('#syncBtn'); await p.waitForFunction(() => !document.getElementById('syncBtn').disabled && !/Syncing/.test(document.getElementById('syncBadge').textContent)); await p.waitForTimeout(100); };
const serverState = async () => JSON.parse(pages.kv.values.get('state') || 'null');

const ann = await planner('Ann');
await ann.waitForTimeout(1500);
check(ann.apiCalls.join(',') === 'GET /api/state', `opening the page reads the shared plan once and nothing else (${ann.apiCalls.join(',')})`);
check(await serverState() === null, 'nothing is written before Sync');
await sync(ann);
check(/^Shared with everyone/.test(await ann.textContent('#syncBadge')), 'hosted: changes are shared');
const seeded = await serverState();
check(seeded && seeded.state.report.current.rows.length === 112, 'the first planner seeds the shared plan with the report');

await ann.click('#triageTableBody button[data-inline-act="confirmaddressed"][data-unit="CN2323"]');
await ann.waitForTimeout(1600);
check(!(await serverState()).state.overrides.CN2323, 'a change is not sent on its own');
check((await ann.textContent('#syncBadge')) === '1 change not synced' && (await ann.textContent('#syncBtn')) === '⇅ Sync (1)', 'the header shows the unsynced change on the Sync button');
if (shots) await ann.screenshot({ path: path.join(shots, 'hosted-sync-pending.png'), clip: { x: 0, y: 0, width: 1440, height: 160 } });
await sync(ann);
check(/^Shared with everyone · synced/.test(await ann.textContent('#syncBadge')) && (await ann.textContent('#syncBtn')) === '⇅ Sync', 'after Sync the badge is clear');
check((await serverState()).state.overrides.CN2323.confirmedAddressed === true, 'a commitment reaches the server');

const bo = await planner('Bo');
const boOpen = await bo.textContent('#triageTableBody tr[data-unit-id="CN2323"] .defect-cell');
check(/✓ Committed · Ann · /.test(boOpen), 'a planner who opens the page sees who committed before any Sync (the log comes with the plan)');
await sync(bo);
const boRow = await bo.textContent('#triageTableBody tr[data-unit-id="CN2323"] .defect-cell');
check(/✓ Committed · Ann · /.test(boRow), 'the second planner sees Ann\'s commitment with her name');

// both edit different units, then both sync: nothing is lost
await bo.click('#triageTableBody tr[data-unit-id="CN2821"]');
await bo.fill('#ovPlannerNote', 'MAC pit 3 after 18:00');
await bo.press('#ovPlannerNote', 'Tab');
await bo.click('#closeInspectorBtn');
await ann.click('#triageTableBody button[data-inline-act="confirmaddressed"][data-unit="CN5470"]');
await sync(bo);
await sync(ann);
await sync(bo);
const s = (await serverState()).state.overrides;
check(s.CN2323?.confirmedAddressed && s.CN5470?.confirmedAddressed && s.CN2821?.plannerNote === 'MAC pit 3 after 18:00', 'edits to different units by two planners merge');
check(/Shift Note: MAC pit 3 after 18:00/.test(await ann.textContent('#triageTableBody tr[data-unit-id="CN2821"]')), 'Ann sees Bo\'s note');
check(/✓ Committed · Ann/.test(await bo.textContent('#triageTableBody tr[data-unit-id="CN5470"]')), 'Bo sees Ann\'s second commitment');

// capacity change by Bo reaches Ann
await bo.click('#toggleCapacityBtn');
await bo.click('#capacityTableBody button[data-step="1"][data-shop="SYM"][data-field="carryoverOccupied"]');
await sync(bo);
await sync(ann);
check((await ann.inputValue('#capacityTableBody input[data-shop="SYM"][data-num="carryoverOccupied"]')) === '1', 'pit carryover changes are shared');
check((await ann.textContent('#configHashBadge')) === (await bo.textContent('#configHashBadge')), 'both planners have the same config hash');

// a shop call and the lock sync too (their log kinds must be accepted by api/state)
await ann.click('.view-tab[data-view="calls"]');
await ann.click('#callDoneBtn');   // the first call (WCT + KIR, South shops come first)
await ann.click('[data-call-key="SEND"]');
await ann.click('#callLockBtn');
await sync(ann);
check(/^Shared with everyone · synced/.test(await ann.textContent('#syncBadge')), `a shop call and the lock sync (${await ann.textContent('#syncBadge')})`);
await sync(bo);
await bo.click('.view-tab[data-view="calls"]');
check(/✓/.test(await bo.textContent('.call-step[data-call-key="CHI"]')) && /Locked/.test(await bo.textContent('.call-step[data-call-key="SEND"]')), 'the other planner sees the call and the lock');

await ann.click('.view-tab[data-view="accountability"]');
const log = await ann.$$eval('#accLogBody tr', (trs) => trs.map((t) => t.textContent));
check(log.some((r) => /Bo/.test(r) && /Note on CN2821/.test(r)) && log.some((r) => /Ann/.test(r) && /Committed to address CN2323/.test(r)) && log.some((r) => /Bo/.test(r) && /SYM: service carryover 0 → 1/.test(r)), 'the shared log has both planners\' changes');
const people = await ann.$$eval('#accountabilityPersonFilter option', (os) => os.map((o) => o.value));
check(people.includes('Ann'), 'planner filter lists who committed');
if (shots) await ann.screenshot({ path: path.join(shots, 'hosted-accountability.png') });

// Revert: discards this window's unsynced changes (after a confirm), back to the last synced plan, no KV call
check(await bo.$eval('#revertBtn', (b) => b.disabled), 'Revert is off with nothing unsynced');
await bo.click('.view-tab[data-view="explorer"]');
await bo.click('#triageTableBody tr[data-unit-id="CN2821"]');
await bo.fill('#ovPlannerNote', 'to be reverted');
await bo.press('#ovPlannerNote', 'Tab');
await bo.click('#closeInspectorBtn');
await bo.evaluate(() => window.trailPlanner.flushNow());
check(/not synced/.test(await bo.textContent('#syncBadge')) && !(await bo.$eval('#revertBtn', (b) => b.disabled)), 'an unsynced change turns Revert on');
let confirmText = '';
bo.once('dialog', (d) => { confirmText = d.message(); d.dismiss(); });
await bo.click('#revertBtn');
await bo.waitForTimeout(200);
check(/Discard 1 unsynced change/.test(confirmText) && /to be reverted/.test(await bo.textContent('#triageTableBody tr[data-unit-id="CN2821"]')), 'Revert asks first; cancelling keeps the change');
const callsBefore = bo.apiCalls.length;
bo.once('dialog', (d) => d.accept());
await bo.click('#revertBtn');
await bo.waitForTimeout(300);
const row = await bo.textContent('#triageTableBody tr[data-unit-id="CN2821"]');
check(/MAC pit 3 after 18:00/.test(row) && !/to be reverted/.test(row), 'Revert brings back the last synced note');
check(/^Shared with everyone/.test(await bo.textContent('#syncBadge')) && bo.apiCalls.length === callsBefore, 'after Revert nothing is pending and no request was made');
if (shots) await bo.screenshot({ path: path.join(shots, 'hosted-revert.png'), clip: { x: 0, y: 0, width: 1440, height: 160 } });

// caching: the page is never stored, and an open page offers a reload once a newer build is deployed
const auth = { Authorization: 'Basic ' + Buffer.from(`${LOGIN.username}:${LOGIN.password}`).toString('base64') };
const pageRes = await fetch(pages.origin, { headers: auth });
check(/no-store/.test(pageRes.headers.get('Cache-Control') || '') && !pageRes.headers.get('ETag'), `the page is served with no-store (${pageRes.headers.get('Cache-Control')})`);
await ann.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await ann.waitForTimeout(400);
check(!(await ann.$('#updateBanner')), 'no reload offer while the build is current');
pages.site.version = 'v9.9.999';
await bo.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
await bo.waitForSelector('#updateBanner', { timeout: 3000 }).catch(() => null);
check(/v9\.9\.999/.test((await bo.textContent('#updateBanner').catch(() => '')) || ''), 'a newer deployed build shows the reload offer');
if (shots) await bo.screenshot({ path: path.join(shots, 'hosted-update-banner.png') });

// ⟲ History: roll the shared plan back to an earlier sync, then undo it
const apiHist = ann.apiCalls.length;
await ann.click('#syncHistoryBtn');
await ann.waitForSelector('#syncHistoryModal.open .sync-hist-table');
check(ann.apiCalls.slice(apiHist).join(',') === 'GET /api/state', `opening History reads the list once (${ann.apiCalls.slice(apiHist).join(',')})`);
const histRows = await ann.$$eval('#syncHistoryModal tbody tr', (trs) => trs.map((t) => t.textContent));
const before = await serverState();
check(histRows.length >= 2 && histRows.length <= 10 && /Current/.test(histRows[0]) && histRows[0].startsWith(`#${before.rev}`), `History lists up to 10 syncs, newest marked current (${histRows.length})`);
if (shots) await (await ann.$('#syncHistoryModal .modal-card')).screenshot({ path: path.join(shots, 'hosted-sync-history.png') });
const target = Number(await ann.getAttribute('#syncHistoryModal [data-hist-restore]', 'data-hist-restore'));
const kept = JSON.parse(pages.kv.values.get(`hist:${target % 10}`));
ann.once('dialog', (d) => d.accept());
await ann.click(`#syncHistoryModal [data-hist-restore="${target}"]`);
await ann.waitForSelector('#syncHistoryModal.open', { state: 'detached', timeout: 3000 }).catch(() => null);
await ann.waitForFunction(() => !document.getElementById('syncHistoryModal').classList.contains('open'));
const after = await serverState();
check(after.rev === before.rev + 1 && JSON.stringify(after.state) === JSON.stringify(kept.state) && after.by === 'Ann', `restoring sync #${target} makes it the shared plan as a new sync (#${after.rev})`);
check(/^Shared with everyone/.test(await ann.textContent('#syncBadge')), 'after the restore nothing is pending in this window');
await sync(bo);
await bo.click('.view-tab[data-view="accountability"]');
check(new RegExp(`Rolled the shared plan back to sync #${target}`).test(await bo.textContent('#accLogBody')), 'the other planner gets the restored plan and the log line');
await ann.click('#syncHistoryBtn');
await ann.waitForSelector(`#syncHistoryModal [data-hist-restore="${before.rev}"]`);
ann.once('dialog', (d) => d.accept());
await ann.click(`#syncHistoryModal [data-hist-restore="${before.rev}"]`);
await ann.waitForFunction(() => !document.getElementById('syncHistoryModal').classList.contains('open'));
check(JSON.stringify((await serverState()).state) === JSON.stringify(before.state), 'the restore can be undone from the same list');
await sync(bo);

// Compare 2 Reports: a window left open since an older report loads the next one; the report the site had stays "previous"
{
  const load = async (p, day) => { await p.setInputFiles('#reportFileInput', { name: `Trail Only Preformatted Report-Dec ${day} 2026-0812.csv`, mimeType: 'text/csv', buffer: Buffer.from(nextDayCsv()) }); await p.waitForTimeout(800); await p.evaluate(() => window.trailPlanner.flushNow()); };
  await load(bo, '03');
  await sync(bo);
  check(/Dec 03/.test((await serverState()).state.report.current.fileName), 'one planner loads and syncs the Dec 03 report');
  // Ann's window still has Dec 02 and was last read hours ago
  await ann.evaluate(() => { const real = window.realNow = Date.now; Date.now = () => real() + 5 * 3600e3; });
  let asked = '';
  ann.once('dialog', (d) => { asked = d.message(); d.dismiss(); });   // Cancel: load without syncing first
  await load(ann, '04');
  check(/last read 5 h ago/.test(asked), `loading a report on an hours-old copy offers a Sync first (${asked.split('\n')[0]})`);
  await sync(ann);
  const rep = (await serverState()).state.report;
  check(/Dec 04/.test(rep.current.fileName) && /Dec 03/.test(rep.previous.fileName) && rep.previous.anchorDate === '2026-12-03', `the report the site had (Dec 03) stays the earlier report for Compare, not this window's Dec 02 (${rep.previous.fileName})`);
  check(/Dec 03/.test(await ann.evaluate(() => window.trailPlanner.appState.previousReport.fileName)), 'and the window that loaded it gets that back on the same Sync');
  await ann.evaluate(() => { Date.now = window.realNow; });
  await sync(bo);
}

// the shared plan does not load when the page opens (cold edge, outage): not a private copy, and Sync loads it
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, httpCredentials: LOGIN });
  await asPlanner(ctx, 'Cy');
  let down = true;
  await ctx.route('**/api/state*', (r) => (down ? r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"cold start"}' }) : r.continue()));
  const cy = await ctx.newPage();
  cy.on('pageerror', (e) => errors.push(`Cy: ${e.message}`));
  await cy.goto(pages.origin);
  await cy.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent !== '0');
  check(/^Shared plan not loaded/.test(await cy.textContent('#syncBadge')) && await cy.isVisible('#syncBtn'), 'a failed first read says so and keeps the Sync button');
  const revBefore = (await serverState()).rev;
  down = false;
  await sync(cy);
  const srv = await serverState();
  const cyOv = await cy.evaluate(() => Object.keys(window.trailPlanner.appState.unitOverrides).filter((k) => window.trailPlanner.appState.unitOverrides[k].confirmedAddressed).sort());
  const srvOv = Object.keys(srv.state.overrides).filter((k) => srv.state.overrides[k].confirmedAddressed).sort();
  check(srv.rev === revBefore && JSON.stringify(cyOv) === JSON.stringify(srvOv) && /^Shared with everyone/.test(await cy.textContent('#syncBadge')), 'Sync then loads the shared plan, and the built-in sample shown meanwhile is not sent');
  await ctx.close();
}

// ⬇ Offline copy: the page exactly as served, and no shared-plan call
const apiBefore = ann.apiCalls.length;
const [offDl] = await Promise.all([ann.waitForEvent('download'), ann.click('#offlineCopyBtn')]);
const offText = await (await import('node:fs/promises')).readFile(await offDl.path(), 'utf8');
const served = await (await fetch(pages.origin, { headers: auth })).text();
check(/^trail-only-planner-v\d+\.\d+\.\d+-offline\.html$/.test(offDl.suggestedFilename()) && offText === served && ann.apiCalls.length === apiBefore, `the offline copy is the page as served (${offDl.suggestedFilename()})`);

check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
pages.close();
console.log(failures ? `shared: ${failures} failure(s)` : 'shared: all checks pass');
process.exit(failures ? 1 : 0);
