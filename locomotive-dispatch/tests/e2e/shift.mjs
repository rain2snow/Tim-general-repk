/**
 * ★ Priorities, map attention and shift turnover, end to end:
 * the start-shift gate keeps the app shut until dispatcher A gives a name. A applies best fixes (deadhead
 * cover, re-task, swap plan), notes and resolves actions, filters to a desk, jumps to the plan editor,
 * then hands over: the turnover downloads as a .txt file and is kept in the app. Dispatcher B, next on
 * the same computer, sees it on the gate and at the top of ★ Priorities. A session file imported with a
 * turnover in its note (a third browser) shows it there too.
 *   node tests/e2e/shift.mjs [screenshotDir]      (after npm run build)
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { launchOptions } from './launch.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const URL_ = pathToFileURL(path.join(root, 'dist/index.html')).href;
const shots = process.argv[2];
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };

const browser = await chromium.launch(launchOptions());
async function dispatcher(ctx) {
  ctx = ctx || await browser.newContext({ viewport: { width: 1440, height: 950 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.route('**/*', (r) => { const u = r.request().url(); return u.startsWith('file:') || u.startsWith('data:') ? r.continue() : r.fulfill({ status: 404, body: '' }); });
  await page.goto(URL_);
  await page.waitForFunction(() => document.getElementById('c-all').textContent !== '0');
  await page.waitForTimeout(200);
  return page;
}
const app = (page, fn, arg) => page.evaluate(fn, arg);
const card = (id) => `.px-card[data-id="${id}"]`;
const firstCard = (page, pred) => page.evaluate((src) => {
  const f = new Function('c', `return (${src})(c)`);
  const c = [...document.querySelectorAll('.px-card')].find((el) => f(el));
  return c ? c.dataset.id : null;
}, pred.toString());

/* ---------------- dispatcher A ---------------- */
const A = await dispatcher();
check(await A.isVisible('#shift-gate') && !!(await A.$('#shift-gate:has-text("No turnovers saved yet")')), 'the start-shift gate covers the app before anyone has started a shift');
await A.click('#shift-start');
check(await A.isVisible('#shift-gate'), 'the gate stays shut without a name');
await A.fill('#shift-by', 'Dispatcher A');
await A.click('#shift-start');
check(!(await A.$('#shift-gate')) && (await A.textContent('#shiftchip')).includes('Dispatcher A'), 'Start shift: the gate opens and the header chip shows who is on shift');
check(await A.evaluate(() => document.getElementById('right').classList.contains('px-on') && !!document.querySelectorAll('.px-card').length),
  'the right panel opens on ★ Priorities with action cards');
const tiles = await A.$$eval('.px-tile b', (b) => b.map((x) => +x.textContent));
check(tiles[0] > 0 && tiles[1] > 0, `tiers counted: ${tiles[0]} act now · ${tiles[1]} today · ${tiles[2]} plan ahead`);
check((await A.$$('.px-hb')).length > 0 && (await A.$$('.px-pulse')).length > 0, 'hub attention badges and act-now pulses on the map');
check(+(await A.textContent('#c-prio')) === tiles[0] + tiles[1], 'tab badge counts act now + today');


// best fix: deadhead cover
const coverId = await firstCard(A, (c) => (c.querySelector('[data-a="fix"]') || {}).textContent?.startsWith('Deadhead'));
const coverK = coverId.slice('short:'.length);
const before = await app(A, (k) => window.dispatchApp.app.stationsByKey[k].have, coverK);
await A.click(`${card(coverId)} [data-a="fix"]`);
const units = await A.$$eval(`${card(coverId)} input[name="u"]`, (i) => i.map((x) => x.value));
await A.fill(`${card(coverId)} input[name="eta"]`, '12/07 14:00');
await A.click(`${card(coverId)} [data-a="confirm"]`);
await A.waitForTimeout(400);
const after = await app(A, ([k, us]) => ({ have: window.dispatchApp.app.stationsByKey[k].have, dh: us.map((u) => window.dispatchApp.app.deadheads[u] && window.dispatchApp.app.deadheads[u].to) }), [coverK, units]);
check(units.length > 0 && after.dh.every((to) => to === coverK) && after.have === before + units.length,
  `Deadhead fix: ${units.join(', ')} deadheaded to ${coverK}, on hand ${before} → ${after.have}`);
check((await A.textContent('#asgchip')).includes(`${units.length} manual`), 'the header "N manual" chip counts them');

// best fix: re-task
const retaskId = await firstCard(A, (c) => c.dataset.id.startsWith('retask:'));
if (retaskId) {
  const [loco, k] = retaskId.slice('retask:'.length).split('@');
  await A.click(`${card(retaskId)} [data-a="fix"]`);
  await A.waitForTimeout(300);
  const asg = await app(A, (l) => window.dispatchApp.app.assignments[l], loco);
  check(asg && asg.k === k && !(await A.$(card(retaskId))), `Re-task fix: ${loco} assigned to ${k}, card cleared`);
} else check(true, 'no re-task action in this snapshot (skipped)');

// best fix: swap plan
const inspId = await firstCard(A, (c) => c.dataset.id.startsWith('insp:'));
await A.click(`${card(inspId)} [data-a="fix"]`);
await A.waitForSelector('#swapdlg.show');
const inspLoco = inspId.slice('insp:'.length).split('@')[0];
check((await A.textContent('#swapdlg')).includes(inspLoco), `Plan swap opens the swap editor with ${inspLoco} going to the shop`);
await A.click('#swapdlg [data-sw="close"]');

// note, done, reopen
const noteId = await firstCard(A, (c) => !c.querySelector('.px-st'));
await A.click(`${card(noteId)} [data-a="note"]`);
await A.fill(`${card(noteId)} textarea`, 'Called the yard, on A461');
await A.click(`${card(noteId)} [data-a="savenote"]`);
await A.waitForTimeout(150);
check((await A.textContent(`${card(noteId)} .px-st`)) === 'planned' && (await app(A, (id) => window.dispatchApp.app.store.get(id), noteId)) === 'Called the yard, on A461',
  'Note: saved as the action plan, card marked planned');
const doneBefore = +(await A.textContent('.px-tile.t-done b'));
await A.click(`${card(noteId)} [data-a="done"]`);
await A.waitForTimeout(150);
check(+(await A.textContent('.px-tile.t-done b')) === doneBefore + 1 && (await app(A, (id) => window.dispatchApp.app.store.get(id + ':done'), noteId)) === '1',
  '✓ Done: resolved flag stored, Done tile counts it');

// desk filter
await A.click('.px-chip[data-desk="South"]');
await A.waitForTimeout(100);
const southHubs = await A.evaluate(() => {
  const m = window.dispatchApp.app.hubModel;
  return [...document.querySelectorAll('.px-card')].map((c) => c.querySelector('.px-top span:nth-child(2)').textContent);
});
check(southHubs.length && southHubs.every((t) => t.endsWith('· South') || t === ''), `My desk = South: ${southHubs.length} cards, all South`);
await A.selectOption('[data-deskhub]', 'WAT');
await A.waitForTimeout(100);
const wat = await A.$$eval('.px-card .px-top span:nth-child(2)', (s) => s.map((x) => x.textContent));
check(wat.length && wat.every((t) => t.startsWith('Waterloo')), `hub filter = Waterloo: ${wat.length} cards`);
await A.click('.px-chip[data-desk=""]');

// map badge filters to its hub
const badgeHub = await A.evaluate(() => {   // a badge inside the map's current view
  const m = document.getElementById('map').getBoundingClientRect();
  const b = [...document.querySelectorAll('.px-hb')].find((el) => { const r = el.getBoundingClientRect(); return r.left > m.left && r.right < m.right && r.top > m.top && r.bottom < m.bottom; });
  return b && b.dataset.hub;
});
await A.click(`.px-hb[data-hub="${badgeHub}"]`);
await A.waitForTimeout(100);
check((await A.inputValue('[data-deskhub]')) === badgeHub, `clicking the ${badgeHub} map badge filters to that hub`);
await A.click('.px-chip[data-desk=""]');

// adjust plan
const planCard = await firstCard(A, (c) => c.dataset.id.startsWith('short:') && !!c.querySelector('[data-a="plan"]'));
await A.click(`${card(planCard)} [data-a="plan"]`);
await A.waitForTimeout(200);
const planK = planCard.slice('short:'.length);
check(await A.evaluate((k) => document.querySelector('.shell').classList.contains('planmode') && !!document.querySelector(`#pl-table tr.sel[data-k="${k}"]`), planK),
  `Adjust plan opens the Captive Plan tab on ${planK}`);
await A.click('#vtab button[data-view="console"]');

// badges toggle + queue tab
await A.click('.px-maptog');
check((await A.$$('.px-hb')).length === 0, 'attention badges can be switched off');
await A.click('.px-maptog');
await A.click('[data-px-pane="queue"]');
check(await A.isVisible('#queue') && !(await A.isVisible('#prio')), '"Queue by hub" shows the original queue');
await A.click('[data-px-pane="prio"]');
if (shots) await A.screenshot({ path: shots + '/shift-priorities.png' });

// hand over
await A.click('#shiftchip');
await A.fill('#shift-note', 'Crew short at Halifax tonight.\nCall the shop about the swap.');
const preview = await A.textContent('#shift-preview');
check(['SHIFT TURNOVER', 'From: Dispatcher A', `Deadhead ${units.join(', ')}`, 'MARKED DONE (1)', 'ACT NOW, NOT YET ADDRESSED', 'NOTE\nCrew short at Halifax tonight.\nCall the shop about the swap.'].every((s) => preview.includes(s)),
  'Hand over: the turnover lists moves, done items, open act-now items and the note');
if (shots) await A.screenshot({ path: shots + '/shift-handover.png' });
const [dl] = await Promise.all([A.waitForEvent('download'), A.click('#shift-export')]);
const txt = readFileSync(await dl.path(), 'utf8');
check(/^turnover_\d{4}-\d{2}-\d{2}_\d{4}_Dispatcher-A\.txt$/.test(dl.suggestedFilename()) && txt === preview.replace(/\n/g, '\r\n'),
  `Export: the turnover downloads as a text file (${dl.suggestedFilename()})`);
check(await A.isVisible('#shift-gate') && (await A.textContent('#shift-gate details summary b')) === 'Dispatcher A' && (await A.textContent('#shift-gate pre')) === preview,
  'the shift ends: back to the gate, which lists the saved turnover');

/* ---------------- dispatcher B, next on the same computer ---------------- */
const B = await dispatcher(A.context());
check(await B.isVisible('#shift-gate') && (await B.$$('#shift-gate details')).length === 1, 'B: the gate lists A’s turnover');
const [again] = await Promise.all([B.waitForEvent('download'), B.click('#shift-gate [data-dl="0"]')]);
check(readFileSync(await again.path(), 'utf8') === txt, 'B: Download .txt gives the same file again');
await B.fill('#shift-by', 'Dispatcher B');
await B.click('#shift-start');
check((await B.textContent('.px-inbox h4')).startsWith('Turnover from Dispatcher A') && (await B.textContent('.px-inbox pre')) === preview,
  'B: the turnover shows at the top of ★ Priorities, line breaks intact');
if (shots) await B.screenshot({ path: shots + '/shift-received.png' });
await B.click('.px-inbox [data-ack]');
check(!(await B.$('.px-inbox')), 'B: Got it puts the turnover away');

// the last five are kept
for (let n = 1; n <= 5; n++) {
  await B.click('#shiftchip');
  await B.click('#shift-export');
  await B.fill('#shift-by', `Dispatcher B${n}`);
  await B.click('#shift-start');
  await B.waitForTimeout(1100);   // distinct end times
}
const kept = await B.evaluate(() => JSON.parse(localStorage.getItem('cn-dispatch.turnovers.v1')).map((t) => t.by));
check(kept.join() === 'Dispatcher B4,Dispatcher B3,Dispatcher B2,Dispatcher B1,Dispatcher B', `only the last 5 turnovers are kept: ${kept.join(', ')}`);

/* ---------------- a session file with a turnover in its note (another browser) ---------------- */
const S = await dispatcher();
await S.fill('#shift-by', 'Dispatcher S'); await S.click('#shift-start');
const file = path.join(mkdtempSync(path.join(tmpdir(), 'sess-')), 'dispatch-session.json');
writeFileSync(file, JSON.stringify({ app: 'cn-locomotive-dispatch', kind: 'session', version: 1, exportedAt: new Date().toISOString(), by: 'Night desk', note: 'Line one\nLine two',
  settings: { theme: 'light', demandDay: null }, plan: null, assignments: {}, deadheads: {}, consists: [], swaps: [], actionPlans: {}, snapshot: null }));
await S.click('#reloadbtn');
await S.setInputFiles('#ho-file', file);
await S.waitForSelector('.ho-card');
await S.click('[data-ho="apply"]');
await S.waitForTimeout(300);
await S.click('#loadcancel');
check((await S.textContent('.px-inbox h4')).startsWith('Turnover from Night desk') && (await S.textContent('.px-inbox pre')) === 'Line one\nLine two',
  'an imported session file’s turnover shows at the top of ★ Priorities');

const errors = [...A.errors, ...B.errors, ...S.errors];
check(!errors.length, 'no page errors' + (errors.length ? ': ' + errors.join('; ') : ''));
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nSHIFT OK');
process.exitCode = failures ? 1 : 0;
