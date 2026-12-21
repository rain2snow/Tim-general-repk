/**
 * Shop Calls, opened from disk: go through the shops one by one, commit units from each call, lock in the
 * commitments and get the summary email; the next day's report is checked against the locked list and a
 * unit still on a train that has not arrived is not counted as missed.
 *
 *   node tests/e2e/calls.mjs [screenshot-dir]
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch, asPlanner } from './launch.mjs';
import { nextDayCsv } from './fixtures.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.error('  ✗ ' + msg); } else console.log('  ✓ ' + msg); };

const browser = await launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: shots ? 2 : 1, acceptDownloads: true });
await asPlanner(ctx, 'Tim');
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const shot = (name) => shots && page.screenshot({ path: path.join(shots, name) });
const toTabs = () => page.evaluate(() => window.scrollTo(0, document.querySelector('.view-tabs-bar').getBoundingClientRect().top + window.scrollY - 215));
const flush = () => page.evaluate(() => window.trailPlanner.flushNow()).then(() => page.waitForTimeout(100));
await page.goto('file://' + path.join(root, 'dist/index.html'));
await page.waitForFunction(() => document.getElementById('kpiTotalUnits').textContent === '112');

check(await page.isVisible('#callsView'), 'the app opens on Shop Breakdown');
check(/^0\. Shop Breakdown/.test(await page.textContent('.view-tab[data-view="calls"]')), 'the tab is named Shop Breakdown');
const firstRow = await page.textContent('#callsView tbody tr');
const vic = await page.$$eval('.call-section', (secs) => { const v = secs[2]; return { head: [...v.querySelectorAll('thead th')].map((t) => t.textContent), rows: [...v.querySelectorAll('tbody tr')].map((r) => r.children[2].textContent.trim()) }; });
check(vic.head[2] === 'Arrival' && vic.rows.length && vic.rows.every((t) => /Stationary|In Yard|Arrives|Tomorrow|In \+|Past ETA|\d{2}\/\d{2}\/\d{4}/.test(t)), `shop truck candidates show their arrival (${vic.rows.join(' | ').slice(0, 200)})`);
check(/^[A-Z]{2,4}\d+\s*[A-Z]{2,3}/.test(firstRow.trim()) && /Now: /.test(firstRow), `each row shows the status and the current location (${firstRow.trim().slice(0, 60)})`);
check((await page.textContent('#shopCallProgress')) === '0/10', 'ten calls to make (WCT + KIR together)');
check((await page.textContent('.call-title')).startsWith('WCT + KIR') && (await page.$$eval('.call-region', (r) => r.map((x) => x.textContent))).join() === 'South,West,East', 'starts with the South shops, then West, then East');
await page.click('.call-step[data-call-key="SYM"]');   // the rest of the script walks SYM, then MAC
const [bd] = await Promise.all([page.waitForEvent('download'), page.click('#bdHtmlBtn')]);
const bdText = await (await import('node:fs/promises')).readFile(await bd.path(), 'utf8');
check(bd.suggestedFilename() === 'trail-only-shop-breakdown-2026-12-02.html' && /Trail-Only Shop Breakdown/.test(bdText) && /SYM-LRC/.test(bdText) && /WCT \+ KIR/.test(bdText) && /In the vicinity: shop truck candidates/.test(bdText), 'every shop\'s breakdown downloads for the shops to prepare');
const [bdc] = await Promise.all([page.waitForEvent('download'), page.click('#bdCsvBtn')]);
check(bdc.suggestedFilename() === 'trail-only-shop-breakdown-2026-12-02.csv', 'and as a CSV');
const heads = await page.$$eval('.call-section-head strong', (h) => h.map((x) => x.textContent));
check(heads[0] === 'At the shop now (3)' && /^Inbound by train \(9\)/.test(heads[1]) && /^In the vicinity: shop truck candidates \(7\)/.test(heads[2]), `the call lists at shop, inbound and nearby units (${heads.join(' | ')})`);
await page.click('[data-call-commit="CN3066"]');
await page.click('[data-call-commit="CN2949"]');
await flush();
check(await page.isVisible('tr.call-committed[data-unit-id="CN3066"]') && await page.isVisible('tr.call-committed[data-unit-id="CN2949"]') && /^SYM2\//.test(await page.textContent('.call-step[data-call-key="SYM"]')), 'committing from the call marks the row and the shop chip');
await toTabs();
await shot('calls-sym.png');
await page.click('#callDoneBtn');
check((await page.textContent('.call-title')).startsWith('EDM') && (await page.textContent('#shopCallProgress')) === '1/10', 'marking the call done moves to the next shop in the region');
await page.click('.call-step[data-call-key="MAC"]');
await page.click('[data-call-commit="CN2821"]');
// hand one of MAC's nearby units to Motive Power from the Inspector
const mpId = await page.$eval('#callsView tr[data-unit-id]:not(.call-committed)', (r) => r.getAttribute('data-unit-id'));
await page.click(`#callsView tr[data-unit-id="${mpId}"] td:first-child`);
await page.waitForSelector('#inspectorDrawer.open');
await page.selectOption('#ovManualShop', 'MP');
await page.waitForTimeout(150);
await page.click('#closeInspectorBtn');
await page.waitForTimeout(200);
for (const k of await page.$$eval('.call-step:not(.done):not(.send)', (cs) => cs.map((c) => c.getAttribute('data-call-key')))) {
  await page.click(`.call-step[data-call-key="${k}"]`);
  await page.click('#callDoneBtn');
}
await page.click('.call-step.send');
check((await page.textContent('#shopCallProgress')) === '10/10' && /Every shop is covered/.test(await page.textContent('#callsView')), 'every shop covered, then the lock step');
check((await page.textContent('#callLockBtn')).includes('Lock in 3 commitment(s) + 1 MP'), 'the lock step counts the commitments and Motive Power');
await page.click('#callLockBtn');
await flush();
const email = await page.textContent('#callEmail');
check(/4 locomotive\(s\)/.test(email) && /SYM — Winnipeg Symington \(2: \d+ today, \d+ tomorrow/.test(email) && /MAC — Toronto MacMillan \(1: /.test(email) && !/Locked in by/.test(email) && !/Not recorded/.test(email), `the summary email lists the locked units by shop, no details row (${email.slice(0, 160)})`);
check(/Planned today\d+Planned tomorrow\d+/.test(email) && new RegExp(`Motive Power \\(1\\).*${mpId}`).test(email), 'the email opens with today / tomorrow counts and lists Motive Power');
check(/\d+ today · \d+ tomorrow.* · 1 Motive Power/.test(await page.textContent('#callLockSummary')), 'the lock bar shows the today / tomorrow summary');
check((await page.textContent('#callCopyToBtn')).includes('SYM-LRC; MACLRC; NOC-MP-DESK'), 'copy "To:" has the mailboxes of shops with commitments and the MP desk');
const [eml] = await Promise.all([page.waitForEvent('download'), page.click('#callEmlBtn')]);
const emlText = await (await import('node:fs/promises')).readFile(await eml.path(), 'utf8');
check(eml.suggestedFilename() === 'trail-only-commitments-2026-12-02.eml' && /^To: SYM-LRC; MACLRC; NOC-MP-DESK\r\n/.test(emlText) && /X-Unsent: 1/.test(emlText), 'the summary exports as an email file ready to send');
const [htmlDl] = await Promise.all([page.waitForEvent('download'), page.click('#callHtmlBtn')]);
const richText = await (await import('node:fs/promises')).readFile(await htmlDl.path(), 'utf8');
check(htmlDl.suggestedFilename() === 'trail-only-commitments-2026-12-02.html' && /^<!DOCTYPE html>/.test(richText) && /To: SYM-LRC; MACLRC; NOC-MP-DESK/.test(richText) && /Planned today/.test(richText) && /Motive Power \(1\)/.test(richText), 'the summary downloads as rich HTML');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#callCsvBtn')]);
check(dl.suggestedFilename() === 'trail-only-locked-commitments-2026-12-02.csv', 'the locked list downloads as a CSV');
await toTabs();
await shot('calls-locked.png');
await page.evaluate(() => { const h = [...document.querySelectorAll('#callEmail h4')].pop(); window.scrollTo(0, h.getBoundingClientRect().top + window.scrollY - 500); });
await shot('calls-locked-mp.png');

// a commitment after the lock is flagged and not checked tomorrow unless re-locked
await page.click('[data-call-key="THO"]');
await page.click('[data-call-commit="CN5470"]');
await page.click('[data-call-key="SEND"]');
check(/1 change\(s\) since the lock/.test(await page.textContent('.call-lock-bar')), 'a change after the lock is flagged');
await flush();
await page.click('.view-tab[data-view="accountability"]');
const log = await page.textContent('#accLogBody');
check(/Locked in 3 commitment\(s\)/.test(log) && /Shop call with CHI done/.test(log), 'the calls and the lock are in the log');

// next day: CN2821 closed, CN2949 still on its train (late), CN3066 left on a road train (missed)
await page.setInputFiles('#reportFileInput', { name: 'Trail Only Preformatted Report-Dec 03 2026-0812.csv', mimeType: 'text/csv', buffer: Buffer.from(nextDayCsv()) });
await page.waitForFunction(() => document.getElementById('activeDatasetLabel').textContent.includes('Dec 03'));
await flush();
await page.click('.view-tab[data-view="accountability"]');
const rows = await page.$$eval('#accCheckBody tr', (trs) => trs.map((t) => t.textContent));
const cells = await page.$$eval('#accCheckBody tr', (trs) => trs.map((t) => [...t.children].map((c) => c.textContent.trim())));
const accHeads = await page.$$eval('#accCheckTable thead th', (h) => h.map((x) => x.textContent));
const tIdx = accHeads.indexOf('Train When Committed'), dIdx = accHeads.indexOf('Defect / Notes');
check(tIdx > 0 && dIdx > 0 && cells.every((c) => c[dIdx] && c[dIdx] !== '—') && cells.some((c) => /^[A-Z]\d{5}-\d{2}/.test(c[tIdx])), `the audit shows the train when committed and the defect (${cells.map((c) => c[tIdx]).join(' | ')})`);
check(rows.length === 3 && /^CN3066.*Missed/.test(rows[0]) && /^CN2949.*Train not arrived yet/.test(rows[1]) && /^CN2821.*Closed/.test(rows[2]), `the locked list is checked; a late train is not missed (${rows.length})`);
const strip = await page.textContent('#accCheckStrip');
check(/Train Not Arrived1/.test(strip) && /Missed1/.test(strip) && /Closed Rate50%/.test(strip) && /Compliance50%/.test(strip), 'rates leave the late train out');
await page.evaluate(() => { document.getElementById('accCheckHead').scrollIntoView(); window.scrollBy(0, -330); });
await shot('calls-next-day-check.png');
await page.click('.view-tab[data-view="calls"]');
check((await page.textContent('#shopCallProgress')) === '0/10', 'a new report starts a new round of calls');

check(errors.length === 0, 'no page errors' + (errors.length ? ': ' + errors.join(' | ') : ''));
await browser.close();
if (failures) { console.error(`calls: ${failures} check(s) failed`); process.exit(1); }
console.log('calls: all checks pass');
