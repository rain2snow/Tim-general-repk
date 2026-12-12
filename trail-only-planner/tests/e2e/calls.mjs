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

check(await page.isVisible('#callsView'), 'the app opens on Shop Calls');
check((await page.textContent('#shopCallProgress')) === '0/10', 'ten calls to make (WCT + KIR together)');
check((await page.textContent('.call-title')).startsWith('SYM'), 'starts with the first shop');
const heads = await page.$$eval('.call-section-head strong', (h) => h.map((x) => x.textContent));
check(heads[0] === 'At the shop now (3)' && /^Inbound by train \(9\)/.test(heads[1]) && /^In the vicinity: shop truck candidates \(5\)/.test(heads[2]), `the call lists at shop, inbound and nearby units (${heads.join(' | ')})`);
await page.click('[data-call-commit="CN3066"]');
await page.click('[data-call-commit="CN2949"]');
await flush();
check(await page.isVisible('tr.call-committed[data-unit-id="CN3066"]') && await page.isVisible('tr.call-committed[data-unit-id="CN2949"]') && /^SYM2\//.test(await page.textContent('.call-step[data-call-key="SYM"]')), 'committing from the call marks the row and the shop chip');
await toTabs();
await shot('calls-sym.png');
await page.click('#callDoneBtn');
check((await page.textContent('.call-title')).startsWith('MAC') && (await page.textContent('#shopCallProgress')) === '1/10', 'marking the call done moves to the next shop');
await page.click('[data-call-commit="CN2821"]');
for (let i = 0; i < 9; i++) await page.click('#callDoneBtn');
check((await page.textContent('#shopCallProgress')) === '10/10' && /Every shop is covered/.test(await page.textContent('#callsView')), 'every shop covered, then the lock step');
check((await page.textContent('#callLockBtn')).includes('Lock in 3 commitment(s)'), 'the lock step counts the commitments');
await page.click('#callLockBtn');
await flush();
const email = await page.textContent('#callEmail');
check(/3 locomotive\(s\)/.test(email) && /SYM — Winnipeg Symington \(2\)/.test(email) && /MAC — Toronto MacMillan \(1\)/.test(email) && /Locked in by Tim/.test(email) && !/Not recorded/.test(email), 'the summary email lists the locked units by shop');
check((await page.textContent('#callCopyToBtn')).includes('SYM-LRC; MACLRC'), 'copy "To:" has the mailboxes of shops with commitments');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#callCsvBtn')]);
check(dl.suggestedFilename() === 'trail-only-locked-commitments-2026-12-02.csv', 'the locked list downloads as a CSV');
await toTabs();
await shot('calls-locked.png');

// a commitment after the lock is flagged and not checked tomorrow unless re-locked
await page.click('[data-call-key="THO"]');
await page.click('[data-call-commit="CN5470"]');
await page.click('[data-call-key="SEND"]');
check(/1 change\(s\) since the lock/.test(await page.textContent('.call-lock-bar')), 'a change after the lock is flagged');
await flush();
await page.click('.view-tab[data-view="accountability"]');
const log = await page.textContent('#accLogBody');
check(/Locked in 3 commitment\(s\) for the Dec 2 report/.test(log) && /Shop call with CHI done/.test(log), 'the calls and the lock are in the log');

// next day: CN2821 closed, CN2949 still on its train (late), CN3066 left on a road train (missed)
await page.setInputFiles('#reportFileInput', { name: 'Trail Only Preformatted Report-Dec 03 2026-0812.csv', mimeType: 'text/csv', buffer: Buffer.from(nextDayCsv()) });
await page.waitForFunction(() => document.getElementById('activeDatasetLabel').textContent.includes('Dec 03'));
await flush();
await page.click('.view-tab[data-view="accountability"]');
const rows = await page.$$eval('#accCheckBody tr', (trs) => trs.map((t) => t.textContent));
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
