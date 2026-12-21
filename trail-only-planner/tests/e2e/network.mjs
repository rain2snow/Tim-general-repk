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
check(nearest === 35, `35 units with no shop mapped to the nearest repair location (got ${nearest})`);
const province = await page.$$eval('#triageTableBody tr', (rows) => rows.filter((r) => r.textContent.includes('≈ province')).map((r) => r.dataset.unitId).sort());
check(province.join() === 'CN2237,CN2616,CN3409', `Saskatchewan line points go to SYM by the province rule (${province.join()})`);
const humboldt = await page.textContent('#triageTableBody tr[data-unit-id="CN3409"]');
check(/SYM/.test(humboldt) && /was EDM/.test(humboldt), 'CN3409 tagged EDM on a train to Humboldt SK is planned to SYM');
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

// Tim retired the LRC Email and Shift Compliance tabs: hidden, and the other tabs renumbered
const visibleTabs = await page.$$eval('.view-tab', (ts) => ts.filter((t) => !t.hidden && getComputedStyle(t).display !== 'none').map((t) => t.textContent.replace(/\s*\(.*$/, '').trim()));
check(visibleTabs.join(' | ') === '0. Shop Breakdown | 1. Locomotive Triage Workbench | 2. Linepoint Shop Truck | 3. Compare 2 Reports | 4. Audit | 5. Unit Map', `tabs renumbered without LRC Email and Shift Compliance (${visibleTabs.join(' | ')})`);
check(!(await page.isVisible('.shop-strip-card')), 'the Network Shop Pit Availability section is gone');
check(!(await page.isVisible('#kpiComplianceCard')) && !(await page.isVisible('#auditPrevPlanTopBtn')), 'the Shift Compliance card and Audit Prev Plan button are gone');
await shot('network-tabs.png');

// Unit Map tab: every unit placed over the network, colour groups, location list, Inspector, zoom
await page.click('.view-tab[data-view="map"]');
await page.waitForSelector('#unitMapSvg .map-place');
const vbHome = await page.getAttribute('#unitMapSvg', 'viewBox');
check((await page.textContent('#mapUnitCount')) === '112', 'the Unit Map tab counts every unit');
const markerSum = () => page.$$eval('#unitMapSvg .map-place > text:not(.map-label)', (ts) => ts.reduce((n, t) => n + Number(t.textContent), 0));
const placed = await markerSum();
const unplaced = Number(((await page.textContent('.map-note')).match(/(\d+) with no known location/) || [0, 0])[1]);
check(placed + unplaced === 112 && (await page.$$('#unitMapSvg .map-line')).length > 100 && (await page.$$('#unitMapSvg .map-shop-codes .map-shop')).length === 11, `units, network lines and 11 shops are drawn (${placed} placed)`);
const legendSum = await page.$$eval('.map-legend-item[data-map-group] strong', (s) => s.reduce((n, x) => n + Number(x.textContent), 0));
check(legendSum === 112, 'the legend counts add up to every unit');
const canvasBox = await page.locator('.map-canvas').boundingBox();
check(canvasBox.y + canvasBox.height <= 1000 + 1 && canvasBox.height >= 600, `opening the tab shows the whole map on screen (${Math.round(canvasBox.y)} + ${Math.round(canvasBox.height)} px)`);
const clusters = await page.$$('#unitMapSvg .map-place.cluster');
check(clusters.length > 0, 'nearby locations are merged into one marker at the full view');
const locRows = await page.$$('#mapSide [data-map-goto]');
check(locRows.length > 50 && /most urgent first/.test(await page.textContent('#mapSide')), 'the side panel lists every location, most urgent first');
await shot('unit-map.png');

// a merged marker zooms in and lists its locations; the markers split as the map zooms in
await page.click('#unitMapSvg .map-place.cluster >> nth=0', { force: true });
check((await page.getAttribute('#unitMapSvg', 'viewBox')) !== vbHome && (await page.$$('#mapSide .map-sub-head [data-map-goto]')).length >= 2, 'clicking a merged marker zooms to it and lists its locations');
check((await markerSum()) === placed, 'zooming keeps every unit on a marker');
await page.click('[data-map-close]');

// a location from the list zooms to it and lists its units; a unit opens the Inspector
await page.click('#mapSide [data-map-goto="TORMACYARON"]');
check(/TORMACYAR ON/.test(await page.textContent('#mapSide')) && (await page.$$('#mapSide [data-map-unit]')).length >= 1, 'a location in the list shows its units');
check(await page.$('#unitMapSvg .map-place.selected') !== null, 'the selected location is highlighted on the map');
const firstUnit = await page.getAttribute('#mapSide [data-map-unit]', 'data-map-unit');
await page.click('#mapSide [data-map-unit]');
await page.waitForTimeout(200);
check(/open/.test(await page.getAttribute('#inspectorDrawer', 'class')) && (await page.textContent('#inspectorDrawer')).includes(firstUnit), 'a unit in the list opens the Inspector');
await page.keyboard.press('Escape');

// find a unit
await page.fill('#mapFind', '2323');
await page.press('#mapFind', 'Enter');
check(await page.$('#mapSide .map-unit.hit[data-map-unit="CN2323"]') !== null, 'finding a unit zooms to its location and highlights it');
await page.fill('#mapFind', '');

// drag moves the map with the pointer (one screen pixel is the same distance both ways)
const box = await page.locator('#unitMapSvg').boundingBox();
const before = (await page.getAttribute('#unitMapSvg', 'viewBox')).split(' ').map(Number);
await page.mouse.move(box.x + 300, box.y + 300);
await page.mouse.down();
await page.mouse.move(box.x + 350, box.y + 340, { steps: 5 });
await page.mouse.up();
const after = (await page.getAttribute('#unitMapSvg', 'viewBox')).split(' ').map(Number);
const k = before[2] / box.width;
check(Math.abs((before[0] - after[0]) - 50 * k) < k && Math.abs((before[1] - after[1]) - 40 * k) < k && Math.abs(before[3] / box.height - k) < k / 100, 'dragging moves the map exactly with the pointer');

const vb0 = await page.getAttribute('#unitMapSvg', 'viewBox');
await page.click('[data-map-zoom="in"]');
check((await page.getAttribute('#unitMapSvg', 'viewBox')) !== vb0, 'zoom changes the view');
await page.click('[data-map-zoom="fit"]');
check((await page.getAttribute('#unitMapSvg', 'viewBox')) === vbHome, 'Fit returns to all units');

// full screen, Esc leaves it
await page.click('[data-map-full]');
const full = await page.locator('.map-canvas').boundingBox();
check(/map-full/.test(await page.getAttribute('#mapView', 'class')) && full.height > canvasBox.height, 'full screen gives the map the whole window');
await shot('unit-map-full.png');
await page.keyboard.press('Escape');
check(!/map-full/.test(await page.getAttribute('#mapView', 'class')), 'Esc leaves full screen');
await page.selectOption('#mapColorBy', 'status');
check(/Dead \(LD \/ DM \/ DIT\)/.test(await page.textContent('.map-legend')), 'colour by unit status');
await page.click('.map-legend-item[data-map-group="STOPPED"]');
const stoppedOff = Number(await page.textContent('.map-note').then((t) => t.match(/^(\d+)/)[1]));
check(stoppedOff < 112 && /off/.test(await page.getAttribute('.map-legend-item[data-map-group="STOPPED"]', 'class')), 'a legend item hides its group');
await page.selectOption('#mapShop', 'SYM');
check(Number(await page.textContent('#mapUnitCount')) < 112, 'the shop filter narrows the map');
await page.check('#mapRoutes');
await shot('unit-map-routes.png');

// Phone: the map is on screen after opening the tab, and two fingers pinch to zoom
const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: shots ? 2 : 1 });
await asPlanner(phone, 'Net Planner');
const pp = await phone.newPage();
pp.on('pageerror', (e) => errors.push(e.message));
await pp.goto('file://' + path.join(root, 'dist/index.html'));
await pp.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent !== '0');
await pp.click('.view-tab[data-view="map"]');
await pp.waitForSelector('#unitMapSvg .map-place');
const pbox = await pp.locator('#unitMapSvg').boundingBox();
check(pbox.y >= 0 && pbox.y < 844 && pbox.height >= 300, `phone: the map is on screen when the tab opens (top ${Math.round(pbox.y)} px)`);
if (shots) await pp.screenshot({ path: path.join(shots, 'unit-map-phone.png') });
const cdp = await phone.newCDPSession(pp);
const cx = pbox.x + pbox.width / 2, cy = pbox.y + pbox.height / 2;
const touch = (type, d) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }] });
const w0 = Number((await pp.getAttribute('#unitMapSvg', 'viewBox')).split(' ')[2]);
await touch('touchStart', 30);
for (let d = 40; d <= 120; d += 20) await touch('touchMove', d);
await touch('touchEnd');
const w1 = Number((await pp.getAttribute('#unitMapSvg', 'viewBox')).split(' ')[2]);
check(w1 < w0 * 0.4, `phone: pinching out zooms in (${Math.round(w0)} -> ${Math.round(w1)} wide)`);
await pp.click('[data-map-full]');
if (shots) await pp.screenshot({ path: path.join(shots, 'unit-map-phone-full.png') });
const fbox = await pp.locator('.map-canvas').boundingBox();
check(fbox.y < 200 && fbox.height > 350, 'phone: full screen puts the map at the top of the screen');
await phone.close();

// ⬇ Offline copy from a page opened from disk: the untouched page, and it runs from disk on its own
await page.evaluate(() => window.scrollTo(0, 0));
const [offDl] = await Promise.all([page.waitForEvent('download'), page.click('#offlineCopyBtn')]);
const offPath = path.join(path.dirname(await offDl.path()), offDl.suggestedFilename());
await offDl.saveAs(offPath);
const offHtml = await (await import('node:fs/promises')).readFile(offPath, 'utf8');
check(/^trail-only-planner-v\d+\.\d+\.\d+-offline\.html$/.test(offDl.suggestedFilename()) && offHtml.startsWith('<!DOCTYPE html>') && /id="kpiTotalUnits">0</.test(offHtml) && !/<g class="map-place[ "]/.test(offHtml), `the offline copy is the page before the app drew anything (${offDl.suggestedFilename()}, ${Math.round(offHtml.length / 1024)} KB)`);
const offPage = await ctx.newPage();
const offRequests = [];
offPage.on('request', (r) => { if (!/^(file|data|blob):/.test(r.url())) offRequests.push(r.url()); });
offPage.on('pageerror', (e) => errors.push('offline copy: ' + e.message));
await offPage.goto('file://' + offPath);
await offPage.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent === '112');
check(offRequests.length === 0, `the offline copy opens from disk with all 112 sample units and no network (${offRequests.join(',')})`);
await offPage.close();

check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
if (failures) { console.error(`network: ${failures} check(s) failed`); process.exit(1); }
console.log('network: all checks pass');
