/**
 * Network additions, opened from disk: Waterloo (WRL) as a target shop, units with no shop mapped to
 * the closest repair location ("≈ nearest"), and WCT + KIR sharing one LRC email tab.
 *
 *   node tests/e2e/network.mjs [screenshot-dir]
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, asPlanner } from './launch.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.error('  ✗ ' + msg); } else console.log('  ✓ ' + msg); };

const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: shots ? 2 : 1, acceptDownloads: true });
await asPlanner(ctx, 'Net Planner');
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = (name) => shots && page.screenshot({ path: path.join(shots, name) });
await page.goto('file://' + path.join(root, 'dist/index.html'));
await page.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent !== '0');
await page.click('.view-tab[data-view="explorer"]');
await page.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent === '112');

// Waterloo
await page.click('#toggleCapacityBtn');
check(/Waterloo/.test(await page.textContent('#capacityTableBody')), 'Waterloo is in the shop capacity table');
await page.click('#toggleCapacityBtn');
check(await page.$('#ovManualShop option[value="WRL"]') !== null, 'Waterloo is a manual shop override option');
const wat = await page.textContent('#triageTableBody tr[data-unit-id="CN3258"]');
check(/WRL/.test(wat) && /Auto-Tagged/.test(wat), 'CN3258 inbound to Waterloo is auto-tagged WRL');

// nearest repair location
const nearest = await page.$$eval('#triageTableBody tr', (rows) => rows.filter((r) => r.textContent.includes('≈ nearest')).length);
check(nearest === 37, `37 units with no shop mapped to the nearest repair location (got ${nearest})`);
const unassigned = await page.$$eval('#triageTableBody tr', (rows) => rows.filter((r) => r.children[3] && r.children[3].textContent.trim() === '—').length);
check(unassigned === 0, 'no unit is left without a shop');
const yetter = await page.textContent('#triageTableBody tr[data-unit-id="CN8852"]');
check(/WRL/.test(yetter) && /≈ nearest/.test(yetter), 'CN8852 sitting at Yetter IA maps to Waterloo');
await page.click('#triageTableBody tr[data-unit-id="CN4956"]');
await page.waitForSelector('#inspectorDrawer.open');
const insp = await page.textContent('#inspectorDrawer');
check(/MAC \(Toronto MacMillan\) · Nearest repair location to present location \(~56 km straight line\)/.test(insp), 'the Inspector explains the nearest-shop mapping');
await shot('network-inspector.png');
await page.click('#closeInspectorBtn');
await page.waitForTimeout(200);
await page.evaluate(() => { const r = document.querySelector('#triageTableBody tr[data-unit-id="CN8852"]'); window.scrollTo(0, r.getBoundingClientRect().top + window.scrollY - 300); });
await shot('network-triage.png');

// manual shop override: Motive Power and not assigned
await page.click('#triageTableBody tr[data-unit-id="CN3043"]');
await page.waitForSelector('#inspectorDrawer.open');
const opts = await page.$$eval('#ovManualShop option', (o) => o.map((x) => x.value));
check(opts.includes('MP') && opts.includes('NONE'), 'the manual shop override offers Motive Power and not assigned');
await page.selectOption('#ovManualShop', 'MP');
await page.waitForTimeout(150);
check(/Motive Power \(NOC-MP-DESK\)/.test(await page.textContent('#inspectorDrawer')), 'the Inspector shows the unit handed to Motive Power');
await shot('network-mp.png');
await page.click('#closeInspectorBtn');
await page.waitForTimeout(200);
const mpRow = await page.textContent('#triageTableBody tr[data-unit-id="CN3043"]');
check(/MP/.test(mpRow) && /Motive Power to Handle/.test(mpRow), 'the triage row shows MP and the action');
await page.click('#triageTableBody tr[data-unit-id="CN8852"]');
await page.waitForSelector('#inspectorDrawer.open');
await page.selectOption('#ovManualShop', 'NONE');
await page.waitForTimeout(150);
await page.click('#closeInspectorBtn');
await page.waitForTimeout(200);
const noneRow = await page.textContent('#triageTableBody tr[data-unit-id="CN8852"]');
check(/Not assigned/.test(noneRow) && !/≈ nearest/.test(noneRow), 'not assigned clears the shop, nearest included');

// manual ETA window: a Day +3 unit pulled in to tomorrow
await page.evaluate(() => { const r = document.querySelector('#triageTableBody tr[data-unit-id="CN2244"]'); window.scrollTo(0, r.getBoundingClientRect().top + window.scrollY - 300); });
await page.click('#triageTableBody tr[data-unit-id="CN2244"]');
await page.waitForSelector('#inspectorDrawer.open');
check((await page.inputValue('#ovEtaWindow')) === '', 'the ETA window starts on auto');
await page.selectOption('#ovEtaWindow', 'DAY_1');
await page.waitForTimeout(150);
check(/Tomorrow \(\+1d\) \(set by planner\)/.test(await page.textContent('#inspectorDrawer')), 'the Inspector shows the planner-set window and the report ETA');
await shot('network-eta-override.png');
await page.click('#closeInspectorBtn');
await page.waitForTimeout(200);
const etaRow = await page.textContent('#triageTableBody tr[data-unit-id="CN2244"]');
check(/✎ Tomorrow/.test(etaRow) && /Edited/.test(etaRow), 'the triage row shows the manual ETA window');

// manual plan override: a service-track unit planned for the heavy bay
await page.evaluate(() => { const r = document.querySelector('#triageTableBody tr[data-unit-id="CN2944"]'); window.scrollTo(0, r.getBoundingClientRect().top + window.scrollY - 300); });
await page.click('#triageTableBody tr[data-unit-id="CN2944"]');
await page.waitForSelector('#inspectorDrawer.open');
await page.selectOption('#ovPool', 'HEAVY');
await page.waitForTimeout(150);
check(/Section B \(Heavy Bay\)/.test(await page.textContent('#inspectorDrawer')), 'the Inspector shows the unit in the Heavy Bay plan');
await shot('network-plan-override.png');
await page.click('#closeInspectorBtn');
await page.waitForTimeout(200);
const poolRow = await page.textContent('#triageTableBody tr[data-unit-id="CN2944"]');
check(/Heavy Bay ✎/.test(poolRow) && /Stage in Heavy Bay|Heavy Bay/.test(poolRow), `the triage row shows the planner-set Heavy Bay slot (${poolRow.replace(/\s+/g, ' ').slice(0, 160)})`);

// Old Defect Notes card: notes older than 30 days by default, the planner can change the days
await page.evaluate(() => window.scrollTo(0, 0));
const old30 = Number(await page.textContent('#kpiOldNotes'));
check(old30 > 0 && (await page.inputValue('#kpiOldDays')) === '30', `the Old Defect Notes card counts notes older than 30 days (${old30})`);
await page.click('#kpiOldNotesCard .kpi-label');
const rows30 = await page.$$eval('#triageTableBody tr[data-unit-id]', (r) => r.length);
check(rows30 === old30, `clicking it filters the workbench (${rows30})`);
await page.fill('#kpiOldDays', '90');
await page.press('#kpiOldDays', 'Enter');
await page.dispatchEvent('#kpiOldDays', 'change');
await page.waitForTimeout(150);
const old90 = Number(await page.textContent('#kpiOldNotes'));
const rows90 = await page.$$eval('#triageTableBody tr[data-unit-id]', (r) => r.length);
check(old90 < old30 && rows90 === old90 && await page.$eval('#kpiOldNotesCard', (c) => c.classList.contains('active')), `changing the days to 90 updates the count and the filter (${old90})`);
await shot('network-old-notes.png');
await page.click('#kpiOldNotesCard .kpi-label');

// WCT + KIR in one LRC email
await page.click('button[data-view="lrc"]');
const tabs = await page.$$eval('#lrcShopTabs button', (b) => b.map((x) => x.getAttribute('data-lrc-shop')));
check(tabs.includes('CHI') && !tabs.includes('WCT') && !tabs.includes('KIR') && tabs.includes('WRL'), `one WCT + KIR tab and a Waterloo tab (${tabs.join(',')})`);
check(tabs.indexOf('CHI') === 5, 'the WCT + KIR tab sits where Woodcrest was');
await page.click('#lrcShopTabs button[data-lrc-shop="CHI"]');
const head = await page.textContent('#lrcHeaderTitle');
check(head === 'To: WoodcrestLRC; Kirk_Yard_Service_pit — Chicago (Woodcrest + Kirk Yard) (WCT + KIR)', 'the header addresses both mailboxes');
const html = await page.innerHTML('#lrcHtmlContainer');
check(html.includes('(WCT) |') && html.includes('(KIR) |'), 'the email has the Woodcrest and Kirk Yard blocks');
check((await page.textContent('#copyMailboxBtn')).includes('WoodcrestLRC; Kirk_Yard_Service_pit'), 'copy "To:" copies both mailboxes');
await shot('network-lrc-chi.png');
const [lrcDl] = await Promise.all([page.waitForEvent('download'), page.click('#downloadRichHtmlBtn')]);
const lrcHtml = await (await import('node:fs/promises')).readFile(await lrcDl.path(), 'utf8');
check(lrcDl.suggestedFilename() === 'lrc-chi-2026-12-02.html' && /^<!DOCTYPE html>/.test(lrcHtml) && lrcHtml.includes('<table'), 'the LRC email downloads as rich HTML');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#exportShopInstrCsvBtn')]);
check(/^shop-instructions-chi-/.test(dl.suggestedFilename()), 'the CSV export is scoped to WCT + KIR');
await page.keyboard.press('Escape');
await page.click('#lrcShopTabs button[data-lrc-shop="ALL"]');
check((await page.textContent('#lrcHeaderTitle')) === 'All 11 Regional LRC Mailboxes Combined', 'the combined view counts 11 shops');

// Unit Map tab: every unit placed over the network, colour groups, location list, Inspector, zoom
await page.click('.view-tab[data-view="map"]');
await page.waitForSelector('#unitMapSvg .map-place');
check((await page.textContent('#mapUnitCount')) === '112', 'the Unit Map tab counts every unit');
const placed = await page.$$eval('#unitMapSvg .map-place text', (ts) => ts.reduce((n, t) => n + Number(t.textContent), 0));
const unplaced = Number(((await page.textContent('.map-note')).match(/(\d+) with no known location/) || [0, 0])[1]);
check(placed + unplaced === 112 && (await page.$$('#unitMapSvg .map-line')).length > 100 && (await page.$$('#unitMapSvg .map-shop')).length === 11, `units, network lines and 11 shops are drawn (${placed} placed)`);
const legendSum = await page.$$eval('.map-legend-item[data-map-group] strong', (s) => s.reduce((n, x) => n + Number(x.textContent), 0));
check(legendSum === 112, 'the legend counts add up to every unit');
await shot('unit-map.png');
await page.click('#unitMapSvg .map-place[data-map-place="TORMACYARON"]', { force: true });
check(/TORMACYARON/.test(await page.textContent('#mapSide')) && (await page.$$('#mapSide [data-map-unit]')).length >= 1, 'clicking a location lists its units');
const firstUnit = await page.getAttribute('#mapSide [data-map-unit]', 'data-map-unit');
await page.click('#mapSide [data-map-unit]');
await page.waitForTimeout(200);
check(/open/.test(await page.getAttribute('#inspectorDrawer', 'class')) && (await page.textContent('#inspectorDrawer')).includes(firstUnit), 'a unit in the list opens the Inspector');
await page.keyboard.press('Escape');
const vb0 = await page.getAttribute('#unitMapSvg', 'viewBox');
await page.click('[data-map-zoom="in"]');
check((await page.getAttribute('#unitMapSvg', 'viewBox')) !== vb0, 'zoom changes the view');
await page.click('[data-map-zoom="fit"]');
check((await page.getAttribute('#unitMapSvg', 'viewBox')) === vb0, 'Fit returns to all units');
await page.selectOption('#mapColorBy', 'status');
check(/Dead \(LD \/ DM \/ DIT\)/.test(await page.textContent('.map-legend')), 'colour by unit status');
await page.click('.map-legend-item[data-map-group="STOPPED"]');
const stoppedOff = Number(await page.textContent('.map-note').then((t) => t.match(/^(\d+)/)[1]));
check(stoppedOff < 112 && /off/.test(await page.getAttribute('.map-legend-item[data-map-group="STOPPED"]', 'class')), 'a legend item hides its group');
await page.selectOption('#mapShop', 'SYM');
check(Number(await page.textContent('#mapUnitCount')) < 112, 'the shop filter narrows the map');
await page.check('#mapRoutes');
await shot('unit-map-routes.png');

check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
if (failures) { console.error(`network: ${failures} check(s) failed`); process.exit(1); }
console.log('network: all checks pass');
