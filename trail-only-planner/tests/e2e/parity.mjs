/**
 * Parity: the rebuilt planner (dist/index.html) against the original Gemini single file
 * (reference/trail-only-planner.original.html). Both pages get the same actions; the HTML of every
 * view, the exports and the JSON bundle must match. Intentional differences are normalised below,
 * each with its reason.
 *
 *   node tests/e2e/parity.mjs [screenshot-dir]
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, asPlanner } from './launch.mjs';
import { nextDayCsv } from './fixtures.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });

const browser = await launch();
let failures = 0, checks = 0;
const fail = (msg) => { failures++; console.error('  ✗ ' + msg); };

async function open(file, rebuilt) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  if (rebuilt) await asPlanner(ctx, 'Parity Planner');
  // the rebuild's network additions (Waterloo, nearest repair location, WCT + KIR email) are compared in legacy mode
  if (rebuilt) await ctx.addInitScript(() => { globalThis.__TRAIL_LEGACY_NETWORK__ = true; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('file://' + path.join(root, file));
  await page.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent !== '0');
  return { page, errors };
}
const orig = await open('reference/trail-only-planner.original.html', false);
const re = await open('dist/index.html', true);

/** Intentional differences of the rebuild, removed before comparing. */
function normalise(html) {
  return html
    // accountability: the committed badge names the planner and time once the log has the commitment
    .replace(/<span class="badge badge-green" title="Committed by [^"]*">✓ Committed · [^<]*<\/span>/g, '<span class="badge badge-green">✓ Committed to Address</span>')
    // ... and the shop-truck row repeats it above the button
    .replace(/<div style="margin-top:4px;"><span class="badge badge-green">✓ Committed to Address<\/span><\/div>(<div style="margin-top:4px;"><button)/g, '$1')
    // ... and the LRC email's [COMMITTED] tag names who committed
    .replace(/\[COMMITTED — [^\]]*\]/g, '[COMMITTED]')
    // compare 2 reports: unique locomotives with new / closed notes (strip boxes and CSV footer)
    .replace(/<div class="audit-stat-box rb-loco-stat">.*?<\/span><\/div>/g, '')
    // LRC email: the rebuild leaves out sections with no units (the original printed "None scheduled ...")
    .replace(/<h4[^>]*>[^<]*\(0\)[^<]*<\/h4><table[^>]*>.*?None scheduled[^<]*<\/td><\/tr>(?:<\/tbody>)?<\/table>/g, '')
    .replace(/ \| Locomotives: \d+ with new notes \(\d+ new to report\), \d+ with closed notes \(\d+ cleared off report\)/g, '');
}

async function same(label, read) {
  checks++;
  const [a, b] = await Promise.all([read(orig.page), read(re.page)]);
  const na = normalise(typeof a === 'string' ? a : JSON.stringify(a)), nb = normalise(typeof b === 'string' ? b : JSON.stringify(b));
  if (na !== nb) {
    let i = 0; while (i < na.length && na[i] === nb[i]) i++;
    fail(`${label} differs at ${i}:\n      original: ${JSON.stringify(na.slice(Math.max(0, i - 80), i + 120))}\n      rebuilt:  ${JSON.stringify(nb.slice(Math.max(0, i - 80), i + 120))}`);
  }
}
const html = (sel) => (p) => p.$eval(sel, (el) => el.innerHTML);
const text = (sel) => (p) => p.$eval(sel, (el) => el.textContent);
const both = (fn) => Promise.all([fn(orig.page), fn(re.page)]);
const settle = () => both((p) => p.waitForTimeout(150));
// the rebuild writes its log ~1.2 s after a change and re-renders with "committed by": wait for it
const flush = () => re.page.evaluate(() => window.trailPlanner.flushNow()).then(settle);

const VIEW_PARTS = ['.kpi-grid', '#shopOverviewGrid', '#capacityTableBody', '#explorerFilterBar', '#triageTableBody', '#activeFilterSummary', '#configHashBadge', '#activeDatasetLabel'];
async function sameDashboard(step) {
  for (const sel of VIEW_PARTS) await same(`${step}: ${sel}`, html(sel));
}
async function sameLrc(step) {
  await both((p) => p.click('.view-tab[data-view="lrc"]'));
  const shops = await orig.page.$$eval('#lrcShopTabs button', (bs) => bs.map((b) => b.getAttribute('data-lrc-shop')));
  for (const s of shops) {
    await both((p) => p.click(`#lrcShopTabs button[data-lrc-shop="${s}"]`));
    await same(`${step}: LRC ${s} tabs`, html('#lrcShopTabs'));
    await same(`${step}: LRC ${s} toggles`, html('#lrcFilterBar'));
    await same(`${step}: LRC ${s} email`, html('#lrcHtmlContainer'));
  }
  await both((p) => p.click('.view-tab[data-view="explorer"]'));
}
async function sameModal(step, button) {
  await both((p) => p.click(button));
  await same(`${step}: modal title`, text('#portableModalTitle'));
  await same(`${step}: modal text`, (p) => p.$eval('#portableTextarea', (t) => t.value));
  await both((p) => p.click('#closePortableModalBtn'));
}

console.log('parity: built-in Dec 02 sample');
await sameDashboard('load');
await sameLrc('load');
await both((p) => p.click('.view-tab[data-view="shoptruck"]'));
await same('load: shop truck', html('#shopTruckTableBody'));
await both((p) => p.click('.view-tab[data-view="explorer"]'));
await sameModal('load: worklist CSV', '#exportCsvBtn');
await sameModal('load: state bundle', '#openStateModalBtn');

console.log('parity: self-tests');
const [ta, tb] = await both((p) => p.evaluate(() => window.runSelfTests().then((r) => r.map((x) => ({ id: x.id, passed: x.passed, detail: x.detail })))));
checks++;
for (let i = 0; i < ta.length; i++) {
  // AT-05 is fixed in the rebuild (the original compared slot ranks in report order and failed on its own sample)
  if (ta[i].id === 'AT-05') { if (ta[i].passed || !tb[i].passed) fail('AT-05: expected original FAIL, rebuilt PASS'); continue; }
  // AT-14: the rebuild leaves empty LRC sections out, so KIR's email has no "None scheduled" line (kirNone=false) and still passes
  if (ta[i].id === 'AT-14') { if (!ta[i].passed || !tb[i].passed || tb[i].detail !== ta[i].detail.replace('kirNone=true', 'kirNone=false')) fail('AT-14: ' + JSON.stringify(tb[i])); continue; }
  if (JSON.stringify(ta[i]) !== JSON.stringify(tb[i])) fail(`self-test ${ta[i].id}: ${JSON.stringify(ta[i])} vs ${JSON.stringify(tb[i])}`);
}
if (tb.filter((x) => x.passed).length !== 21) fail(`rebuilt self-tests: ${tb.filter((x) => x.passed).length}/21`);

console.log('parity: KPI cards, multi-select filters, search, sort');
for (const k of ['OPP_0_1D', 'T1_T3', 'ESCAPE_MISMATCH', 'FRA_OVERDUE', 'TRUNCATION_HOLD', 'SLOT_DEFERRED', 'ALL']) {
  await both((p) => p.click(`.kpi-card[data-kpi="${k}"]`));
  await same(`kpi ${k}`, html('#triageTableBody'));
}
await both((p) => p.click('button[data-ms-toggle="etaFilter"]'));
await both((p) => p.click('input[data-ms-key="etaFilter"][data-ms-val="DAY_0"]'));
await both((p) => p.click('input[data-ms-key="etaFilter"][data-ms-val="AT_SHOP_NOW"]'));
await both((p) => p.click('button[data-ms-toggle="shopFilter"]'));
await both((p) => p.click('input[data-ms-key="shopFilter"][data-ms-val="MAC"]'));
await both((p) => p.click('input[data-ms-key="shopFilter"][data-ms-val="SYM"]'));
await sameDashboard('filters');
await both((p) => p.click('#shopOverviewGrid button[data-strip-shop="EDM"]'));
await same('strip toggle', html('#triageTableBody'));
await both((p) => p.click('#clearFiltersBtn'));
await both((p) => p.fill('#searchInput', 'MAC'));
await same('search', html('#triageTableBody'));
await both((p) => p.fill('#searchInput', ''));
for (const k of ['trailOnlyHours', 'etaOffsetDays', 'id', 'id']) {
  await both((p) => p.click(`#triageTable th[data-sort="${k}"]`));
  await same(`sort ${k}`, html('#triageTable'));
}

console.log('parity: commitments, quick fix, hold, Inspector overrides');
const first = await orig.page.$eval('#triageTableBody button[data-inline-act="confirmaddressed"]', (b) => b.getAttribute('data-unit'));
await both((p) => p.click(`#triageTableBody button[data-inline-act="confirmaddressed"][data-unit="${first}"]`));
await both((p) => p.click('#triageTableBody button[data-inline-act="quickfix"]'));
await both((p) => p.click('#triageTableBody button[data-inline-act="holdyard"]'));
await flush();
await sameDashboard('inline buttons');
await both((p) => p.click('#triageTableBody tr[data-unit-id="CN2323"]'));
await both((p) => p.selectOption('#ovManualShop', 'MAC'));
await both((p) => p.fill('#ovPlannerNote', 'Coordinate with MAC LRC before 14:00'));
await both((p) => p.$eval('#ovPlannerNote', (t) => t.dispatchEvent(new Event('change', { bubbles: true }))));
await flush();
await same('inspector telemetry', html('#inspTelemetryGrid'));
await same('inspector title', text('#inspUnitTitle'));
await both((p) => p.click('#closeInspectorBtn'));
await sameDashboard('inspector');
await sameLrc('commitments');
await both((p) => p.click('.view-tab[data-view="shoptruck"]'));
await both((p) => p.click('#shopTruckTableBody button[data-inline-act="confirmaddressed"]'));
await flush();
await same('shop truck commit', html('#shopTruckTableBody'));
await both((p) => p.click('.view-tab[data-view="explorer"]'));

console.log('parity: pit capacity, winter priority, shift date');
await both((p) => p.click('#toggleCapacityBtn'));
for (let i = 0; i < 3; i++) await both((p) => p.click('#capacityTableBody button[data-step="1"][data-shop="SYM"][data-field="carryoverOccupied"]'));
await both((p) => p.fill('#capacityTableBody input[data-shop="MAC"][data-num="dailyServiceCap"]', '3'));
await both((p) => p.press('#capacityTableBody input[data-shop="MAC"][data-num="dailyServiceCap"]', 'Enter'));
await both((p) => p.$eval('#capacityTableBody input[data-shop="MAC"][data-num="dailyServiceCap"]', (t) => t.dispatchEvent(new Event('change', { bubbles: true }))));
await both((p) => p.click('#capacityTableBody input[data-shop="MEM"][data-bool="lvvrCertified"]'));
await both((p) => p.click('#winterPriorityToggle'));
await settle();
await sameDashboard('capacity');
await sameLrc('capacity');
await sameModal('capacity: state bundle', '#openStateModalBtn');

console.log('parity: next-day report, compliance audit, note diff');
const next = { name: 'Trail Only Preformatted Report-Dec 03 2026-0812.csv', mimeType: 'text/csv', buffer: Buffer.from(nextDayCsv()) };
await both((p) => p.click('.view-tab[data-view="compliance"]'));
await both((p) => p.click('#stageCurrentAsPrevBtn'));
await both((p) => p.setInputFiles('#reportFileInput', next));
await both((p) => p.waitForFunction(() => document.getElementById('activeDatasetLabel').textContent.includes('Dec 03')));
await settle();
await sameDashboard('next day');
await same('audit strip', html('#complianceSummaryStrip'));
await same('audit table', html('#complianceTableBody'));
for (const f of ['ESCAPED', 'STAGED', 'CLOSED', 'ALL']) {
  await both((p) => p.selectOption('#complianceStatusFilter', f));
  await same(`audit ${f}`, html('#complianceTableBody'));
}
await sameModal('audit CSV', '#exportAuditCsvBtn');
await both((p) => p.click('.view-tab[data-view="compare"]'));
await both((p) => p.click('#useActiveAsBBtn'));
await both((p) => p.setInputFiles('#compareFileInputA', { name: 'Trail Only Preformatted Report-Dec 02 2026-1243.csv', mimeType: 'text/csv', buffer: Buffer.from(nextDayCsv({ base: true })) }));
await settle();
await same('compare strip', html('#compareSummaryStrip'));
// rebuild only: unique locomotives behind the new and closed notes (2 locos with new notes, 5 with closed)
checks++;
if (!/Unique Locos, New Notes2.*1 new to the report.*Unique Locos, Closed Notes5.*4 cleared off the report/.test(await re.page.textContent('#compareSummaryStrip'))) fail('compare strip: unique locomotive counts');
for (const f of ['CHANGES', 'NEW', 'CLOSED', 'PERSISTENT', 'ALL']) {
  await both((p) => p.selectOption('#compareStatusFilter', f));
  await same(`compare ${f}`, html('#compareTableBody'));
}
await sameModal('compare CSV', '#exportCompareCsvBtn');
await both((p) => p.click('.view-tab[data-view="lrc"]'));
await both((p) => p.click('#lrcShopTabs button[data-lrc-shop="ALL"]'));
await both((p) => p.click('button[data-lrc-preset="ALL_DAYS"]'));
await same('LRC all days', html('#lrcHtmlContainer'));
await both((p) => p.click('input[data-lrc-sec="SEC_C"]'));
await same('LRC partial scope', html('#lrcHtmlContainer'));
await sameModal('shop CSV', '#exportShopInstrCsvBtn');

if (shots) {
  await re.page.click('.view-tab[data-view="explorer"]');
  await re.page.screenshot({ path: path.join(shots, 'parity-rebuilt.png') });
}
for (const s of [orig, re]) if (s.errors.length) fail('page errors: ' + s.errors.join(' | '));
await browser.close();
console.log(failures ? `parity: ${failures} difference(s) in ${checks} checks` : `parity: ${checks} checks match`);
process.exit(failures ? 1 : 0);
