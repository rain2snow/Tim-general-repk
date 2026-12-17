/**
 * Accountability, opened from disk: the "who is planning?" dialog, commitments recorded with the
 * planner's name and time, the Accountability view, the Inspector history, a reload keeping
 * everything, and a committed unit that drops off the next day's report showing as addressed.
 *
 *   node tests/e2e/accountability.mjs [screenshot-dir]
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './launch.mjs';
import { nextDayCsv } from './fixtures.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.error('  ✗ ' + msg); } else console.log('  ✓ ' + msg); };

const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: shots ? 2 : 1, acceptDownloads: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const url = 'file://' + path.join(root, 'dist/index.html');
const flush = () => page.evaluate(() => window.trailPlanner.flushNow()).then(() => page.waitForTimeout(100));
const shot = (name) => shots && page.screenshot({ path: path.join(shots, name) });

await page.goto(url);
await page.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent === '112');
check(await page.isVisible('#identityModal'), 'asks who is planning on first open');
await page.click('#identitySaveBtn');
check(/Enter your name/.test(await page.textContent('#identityMsg')), 'a name is required');
await page.fill('#identityInput', 'Dana Planner');
await page.press('#identityInput', 'Enter');
await page.click('.view-tab[data-view="explorer"]');
check(!(await page.isVisible('#identityModal')) && (await page.textContent('#plannerName')) === 'Dana Planner', 'the name shows in the header');
check((await page.textContent('#syncBadge')) === 'Saved in this browser', 'opened from disk: saved in this browser');

// commit two units: CN2323 (FRA overdue, gone from the next report) and CN5470 (sitting at THO)
for (const id of ['CN2323', 'CN5470']) await page.click(`#triageTableBody button[data-inline-act="confirmaddressed"][data-unit="${id}"]`);
await flush();
const badge = await page.textContent('#triageTableBody tr[data-unit-id="CN2323"] .defect-cell');
check(/✓ Committed · Dana Planner · /.test(badge), 'the triage row names who committed');
await page.click('#triageTableBody tr[data-unit-id="CN2323"]');
await page.fill('#ovPlannerNote', 'Intercept at Calgary, MAC LRC aware');
await page.press('#ovPlannerNote', 'Tab');
await flush();
const hist = await page.textContent('#inspHistory');
check(/Committed to address CN2323/.test(hist) && /Note on CN2323/.test(hist) && /Dana Planner/.test(hist), 'the Inspector lists the unit\'s history with the name');
await shot('inspector-history.png');
await page.click('#closeInspectorBtn');

await page.click('.view-tab[data-view="accountability"]');
check((await page.textContent('#accountabilityCount')) === '2', 'the tab counts 2 commitments');
const rows = await page.$$eval('#accCommitBody tr', (trs) => trs.map((t) => t.textContent));
check(rows.length === 2 && rows.every((r) => r.includes('Dana Planner')), 'both commitments name the planner');
check(!(await page.$('#accUnownedBody tr[data-unit-id="CN2323"]')) && Boolean(await page.$('#accUnownedBody tr[data-unit-id="CN2821"]')), 'a committed FRA unit leaves the no-owner list; others stay');
await page.click('#accUnownedBody button[data-unit="CN2821"]');
await flush();
check((await page.textContent('#accountabilityCount')) === '3', 'commit straight from the no-owner list');
const log = await page.$$eval('#accLogBody tr', (trs) => trs.map((t) => t.textContent));
check(log.length === 4 && /Committed to address CN2821/.test(log[0]), 'the activity log lists every change, newest first');
await shot('accountability.png');

// a reload keeps the report, commitments and the log
await page.reload();
await page.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent !== '0');
await page.click('.view-tab[data-view="explorer"]');
await page.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent === '112');
check(!(await page.isVisible('#identityModal')), 'the name is remembered');
await page.click('.view-tab[data-view="accountability"]');
check((await page.textContent('#accountabilityCount')) === '3' && (await page.$$('#accLogBody tr')).length === 4, 'commitments and the log survive a reload');

// CN3066 is committed too; on the next report it has left on a road train (missed)
await page.click('.view-tab[data-view="explorer"]');
await page.fill('#searchInput', 'CN3066');
await page.click('#triageTableBody button[data-inline-act="confirmaddressed"][data-unit="CN3066"]');
await page.fill('#searchInput', '');
await page.locator('#searchInput').blur();
await flush();
await page.click('.view-tab[data-view="accountability"]');
check(await page.isVisible('#accCheckEmpty') && !(await page.isVisible('#accountabilityMissed')), 'no next-day check before the next report');

// next day: CN2323 and CN2821 have been repaired and are gone from the report
await page.setInputFiles('#reportFileInput', { name: 'Trail Only Preformatted Report-Dec 03 2026-0812.csv', mimeType: 'text/csv', buffer: Buffer.from(nextDayCsv()) });
await page.waitForFunction(() => document.getElementById('activeDatasetLabel').textContent.includes('Dec 03'));
await flush();
await page.click('.view-tab[data-view="accountability"]');
const cleared = await page.textContent('#accCommitBody');
check(/CN2323.*Cleared from report/.test(cleared), 'a committed unit off the next report shows as cleared (addressed)');

// Compare 2 Reports is filled in with the previous report (A) and today's (B)
await page.click('.view-tab[data-view="compare"]');
check((await page.textContent('#compareFileLabelA')).includes('Dec 02') && (await page.textContent('#compareFileLabelB')).includes('Dec 03'), 'compare defaults to the previous report vs today');
check(await page.isVisible('#compareAutoPill') && (await page.textContent('#compareChangesCount')) === '5' && /Newly Generated \(Units\)\+1New to the report · 2 new note\(s\)Closed \(Units\)-4Cleared off the report · 5 closed note\(s\)/.test(await page.textContent('#compareSummaryStrip')), `the default comparison is shown and counted (${await page.textContent('#compareChangesCount')} | ${await page.textContent('#compareSummaryStrip')})`);
await page.click('#swapCompareFilesBtn');
check(!(await page.isVisible('#compareAutoPill')) && await page.isVisible('#compareDefaultBtn') && (await page.textContent('#compareFileLabelA')).includes('Dec 03'), 'picking files by hand replaces the default');
await page.click('#compareDefaultBtn');
check((await page.textContent('#compareFileLabelA')).includes('Dec 02') && await page.isVisible('#compareAutoPill'), '"Previous vs Today" restores the default');
await shot('compare-default.png');
const perfRows = await page.$$eval('#compareShopPerf tbody tr', (trs) => trs.map((t) => [...t.children].slice(0, 7).map((c) => c.textContent.trim())));
const perfTotal = perfRows[perfRows.length - 1];
check(await page.isVisible('#compareShopPerf') && /closed v committed/.test(await page.textContent('#compareShopPerf')) && perfTotal[0] === 'All shops' && perfTotal.slice(1).join('|') === '4|2|1|0|1|50%' && perfRows.slice(0, -1).reduce((n, r) => n + Number(r[1]), 0) === 4, `Compare shows closed v committed per shop under the cards (${perfRows.map((r) => r.join(' ')).join(' / ')})`);
if (shots) await (await page.$('#compareShopPerf')).screenshot({ path: path.join(shots, 'compare-shop-performance.png') });
await page.click('.view-tab[data-view="accountability"]');

// the next-day check scored each of yesterday's 4 commitments
check((await page.textContent('#accountabilityMissed')) === '1 missed', 'the tab flags 1 missed commitment');
const strip = await page.textContent('#accCheckStrip');
check(/Commitments Checked4/.test(strip) && /Closed2/.test(strip) && /At Shop, Not Closed1/.test(strip) && /Missed1/.test(strip) && /Closed Rate50%/.test(strip), 'check summary: 4 checked, 2 closed, 1 at shop, 1 missed');
const checkRows = await page.$$eval('#accCheckBody tr', (trs) => trs.map((t) => t.textContent));
check(checkRows.length === 4 && /^CN3066.*Dana Planner.*Missed.*Missed 1 day running.*Q11651-02/.test(checkRows[0]) && /CN5470.*At shop, not closed yet/.test(checkRows[1]) && checkRows.slice(2).every((t) => /Closed.*Off the report/.test(t)), 'each unit is closed, at shop or missed, missed first');
check(/Dana Planner42101\s*50%/.test(await page.textContent('#accTrackBody')), 'the planner\'s track record');
const byShop = await page.textContent('#accShopClosed');
check(/^Closed by shop/.test(byShop) && /2 notes closed$/.test(byShop.trim()), `closed notes summarised by shop (${byShop})`);
if (shots) { await page.$eval('#accCheckStrip', (e) => e.scrollIntoView({ block: 'center' })); await (await page.$('#accCheckPanel')).screenshot({ path: path.join(shots, 'audit-closed-by-shop.png') }); }
check(/CN3066.*Missed 1 day running/.test(await page.textContent('#accCommitBody')), 'the missed commitment carries over, flagged');
check(/Next-day check of Dec 2 commitments against the Dec 3 report: 2 closed, 1 at shop, 1 missed/.test(await page.textContent('#accLogBody')), 'the check is in the activity log');
await page.evaluate(() => { document.getElementById('accCheckHead').scrollIntoView(); window.scrollBy(0, -330); });
await shot('next-day-check.png');
await page.click('#accCheckBody tr[data-unit-id="CN3066"]');
const h3066 = await page.textContent('#inspHistory');
check(/Check: missed/.test(h3066) && /Dec 2 commitment \(committed by Dana Planner\) on the Dec 3 report: missed/.test(h3066), 'the unit history shows the missed check');
await shot('next-day-check-history.png');
await page.click('#closeInspectorBtn');
await page.click('#exportCheckCsvBtn');
const ccsv = await page.$eval('#portableTextarea', (t) => t.value);
check(ccsv.startsWith('CHECK_DATE,COMMITTED_ON,UNIT_ID') && /2026-12-03,2026-12-02,CN3066,Dana Planner,.*Missed/.test(ccsv), 'next-day check CSV export');
await page.click('#closePortableModalBtn');
// loading the same day's report again does not run a second check
await page.setInputFiles('#reportFileInput', { name: 'Trail Only Preformatted Report-Dec 03 2026-0812.csv', mimeType: 'text/csv', buffer: Buffer.from(nextDayCsv()) });
await flush();
await page.click('.view-tab[data-view="accountability"]');
check((await page.$$eval('#accLogBody tr', (trs) => trs.filter((t) => /Next-day check of/.test(t.textContent)).length)) === 1, 'the same report date is checked once');
const logText = await page.textContent('#accLogBody');
check(/Loaded report Trail Only Preformatted Report-Dec 03 2026-0812.csv/.test(logText) && /baseline for the shift compliance audit/.test(logText), 'loading the report and the audit baseline are logged');
await page.click('#accCommitBody button[data-acc-release="CN2323"]');
await flush();
check(/Withdrew the commitment on CN2323/.test(await page.textContent('#accLogBody')) && (await page.textContent('#accountabilityCount')) === '3', 'releasing a cleared commitment is logged');
await page.selectOption('#accountabilityPersonFilter', 'Dana Planner');
check((await page.$$('#accCommitBody tr')).length === 3, 'filter by planner');

await page.click('.view-tab[data-view="accountability"]');
await page.click('#exportAccountabilityCsvBtn');
const csv = await page.$eval('#portableTextarea', (t) => t.value);
check(csv.startsWith('UNIT_ID,COMMITTED_BY') && csv.includes('CN5470,Dana Planner'), 'accountability CSV export');
await page.click('#closePortableModalBtn');

check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
console.log(failures ? `accountability: ${failures} failure(s)` : 'accountability: all checks pass');
process.exit(failures ? 1 : 0);
