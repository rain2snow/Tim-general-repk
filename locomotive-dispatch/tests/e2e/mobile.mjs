/**
 * Phone layout: every view fits a 390 px wide touch screen without sideways page scroll, the header
 * stays one row, and the Board / Map / Actions tabs, view switcher and popups work by tap.
 *   node tests/e2e/mobile.mjs [screenshotDir]      (after npm run build)
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
import { launchOptions, onShift } from './launch.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const URL_ = pathToFileURL(path.join(root, 'dist/index.html')).href;
const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };

const browser = await chromium.launch(launchOptions());
const { defaultBrowserType, ...phone } = devices['iPhone 13'];
const ctx = await browser.newContext({ ...phone });
const page = await ctx.newPage();
await onShift(page);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/*', (r) => { const u = r.request().url(); return u.startsWith('file:') || u.startsWith('data:') ? r.continue() : r.fulfill({ status: 404, body: '' }); });
await page.goto(URL_);
await page.waitForFunction(() => document.getElementById('c-all').textContent !== '0');
await page.waitForTimeout(300);

const W = phone.viewport.width;
const shot = async (name) => { if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
// Elements wider than the screen that are not inside a horizontal scroller.
const overflow = () => page.evaluate((w) => {
  const bad = [];
  const scrolls = (el) => { for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX) && p.scrollWidth > p.clientWidth) return true; } return false; };
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || getComputedStyle(el).visibility === 'hidden') continue;
    if ((r.right > w + 1 || r.left < -1) && !scrolls(el) && !el.closest('.leaflet-pane,.leaflet-control-container')) bad.push(`${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''} [${Math.round(r.left)},${Math.round(r.right)}]`);
  }
  return { docW: document.documentElement.scrollWidth, bad: bad.slice(0, 8) };
}, W);
// Tap targets that are visible and smaller than the 32 px floor.
const smallTargets = (sel) => page.evaluate((sel) => [...document.querySelectorAll(sel)].filter((el) => {
  const r = el.getBoundingClientRect(); return r.width && r.height && (r.height < 32 || r.width < 32);
}).map((el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)} "${(el.textContent || el.title || '').trim().slice(0, 18)}"`), sel);

const header = await page.evaluate(() => document.querySelector('header').getBoundingClientRect().height);
check(header <= 120, `header is compact (${Math.round(header)} px)`);
let o = await overflow();
check(o.docW <= W, `console: no sideways page scroll (doc ${o.docW}px) ${o.bad.join(' | ')}`);
const st = await smallTargets('header button, header input, .mtab button');
check(st.length === 0, `header tap targets >= 32 px ${st.join(' | ')}`);
await shot('01-map');

const mapH = await page.evaluate(() => document.getElementById('map').getBoundingClientRect().height);
check(mapH > 400, `map fills the screen (${Math.round(mapH)} px tall)`);

for (const [tab, id] of [['left', 'left'], ['right', 'right']]) {
  await page.tap(`.mtab button[data-tab="${tab}"]`);
  await page.waitForTimeout(250);
  const r = await page.evaluate((id) => { const b = document.getElementById(id).getBoundingClientRect(); return { w: b.width, l: b.left, vis: getComputedStyle(document.getElementById(id)).display !== 'none' }; }, id);
  check(r.vis && r.w >= W - 2 && r.l >= -1, `${tab} panel opens full width (${Math.round(r.w)} px)`);
  o = await overflow();
  check(o.docW <= W, `${tab} panel: no sideways scroll ${o.bad.join(' | ')}`);
  await shot(`02-${tab}`);
}
await page.tap('.mtab button[data-tab="map"]');
await page.waitForTimeout(250);
check(await page.evaluate(() => !document.getElementById('left').classList.contains('show') && !document.getElementById('right').classList.contains('show')), 'Map tab closes both panels');

// A terminal popup opens from a tap on a station dot and fits the screen.
const pt = await page.evaluate(() => {
  for (const d of document.querySelectorAll('.leaflet-marker-icon .mk-dot')) {
    const r = d.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (r.width >= 8 && y > 160 && y < innerHeight - 120 && x > 30 && x < innerWidth - 30 && d.parentElement.contains(document.elementFromPoint(x, y))) return { x, y };
  }
  return null;
});
check(!!pt, 'found a station dot to tap');
if (pt) {
  await page.touchscreen.tap(pt.x, pt.y);
  await page.waitForTimeout(700);
  const pop = await page.evaluate(() => { const p = [...document.querySelectorAll('.leaflet-popup')].pop(); if (!p) return null; const r = p.getBoundingClientRect(); return { l: r.left, r: r.right }; });
  check(!!pop && pop.l >= -1 && pop.r <= W + 1, `station popup opens and fits the width ${pop ? `[${Math.round(pop.l)},${Math.round(pop.r)}]` : ''}`);
  const tabs = await page.$$('.leaflet-popup .ptab');
  if (tabs.length > 1) { await tabs[1].tap(); await page.waitForTimeout(200); check(await page.evaluate(() => !!document.querySelector('.leaflet-popup')), 'popup survives a tab tap'); }
  await shot('03-popup');
  await page.evaluate(() => document.querySelector('.leaflet-popup-close-button')?.click());
}

for (const view of ['dash', 'fleet', 'actions', 'plan']) {
  await page.evaluate((v) => document.querySelector(`#vtab button[data-view="${v}"]`).scrollIntoView(), view);
  await page.tap(`#vtab button[data-view="${view}"]`);
  await page.waitForTimeout(400);
  o = await overflow();
  check(o.docW <= W, `${view}: no sideways page scroll (doc ${o.docW}px) ${o.bad.join(' | ')}`);
  if (view === 'dash') {
    const nameW = await page.evaluate(() => document.querySelector('.r-region .nm').getBoundingClientRect().width);
    check(nameW >= 180, `dashboard region names have room (${Math.round(nameW)} px)`);
    const before = await page.evaluate(() => [...document.querySelectorAll('#dbody .r-zone')].filter((r) => r.offsetParent).length);
    await page.tap('#dbody .r-region');
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => [...document.querySelectorAll('#dbody .r-zone')].filter((r) => r.offsetParent).length);
    check(after > before, `tapping a region expands its zones (${before} → ${after})`);
  }
  await shot(`04-${view}`);
}

check(errors.length === 0, `no page errors ${errors.join(' | ')}`);

// Phone held sideways and a tablet: no sideways scroll, and the Actions queue is reachable.
for (const [name, dev] of [['landscape', devices['iPhone 13 landscape']], ['tablet', devices['iPad (gen 7)']]]) {
  const { defaultBrowserType: _, ...opts } = dev;
  const p = await (await browser.newContext(opts)).newPage();
  await onShift(p);
  await p.route('**/*', (r) => { const u = r.request().url(); return u.startsWith('file:') || u.startsWith('data:') ? r.continue() : r.fulfill({ status: 404, body: '' }); });
  await p.goto(URL_);
  await p.waitForFunction(() => document.getElementById('c-all').textContent !== '0');
  const w = opts.viewport.width;
  check(await p.evaluate(() => document.documentElement.scrollWidth) <= w, `${name} (${w}px): no sideways page scroll`);
  await p.tap('.mtab button[data-tab="right"]');
  await p.waitForTimeout(250);
  const r = await p.evaluate(() => { const b = document.getElementById('right').getBoundingClientRect(); return { w: b.width, r: b.right }; });
  check(r.w >= 300 && r.r <= w + 1, `${name}: Actions panel opens on screen (${Math.round(r.w)} px wide)`);
  if (shots) await p.screenshot({ path: path.join(shots, `05-${name}.png`) });
}
await browser.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall mobile checks passed');
process.exit(failures ? 1 : 0);
