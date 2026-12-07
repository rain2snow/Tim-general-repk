/**
 * Shared snapshot on the hosted console, end to end: a local server runs the real Pages Functions
 * (login middleware + functions/api/snapshot.js) over an in-memory KV and serves dist/index.html.
 * Dispatcher A uploads an STP export; dispatcher B, in a separate browser, opens the console and
 * gets it. Reverting to the built-in snapshot clears it for everyone.
 *   node tests/e2e/shared.mjs [screenshotDir]      (after npm run build)
 */
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { onRequest as middleware } from '../../functions/_middleware.js';
import { onRequest as snapshotApi } from '../../functions/api/snapshot.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { launchOptions } from './launch.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.argv[2];
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };

// --- a stand-in for Cloudflare Pages: same functions, KV kept in memory ---
const store = new Map();
const env = {
  AUTH_USER: 'dispatch', AUTH_PASS: 'test-only',
  DISPATCH_KV: { get: async (k) => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } },
};
const html = readFileSync(path.join(root, 'dist/index.html'));
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const url = `http://${req.headers.host}${req.url}`;
  const request = new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
  const next = async () => (new URL(url).pathname === '/api/snapshot'
    ? snapshotApi({ request, env })
    : new Response(html, { headers: { 'Content-Type': 'text/html' } }));
  const out = await middleware({ request, env, next });
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

/** STP CSV regenerated from the baked snapshot, dated after it so it is the newest. */
async function writeCsv() {
  const { loadData, rowsFromSnapshot } = await import('../fixtures/snapshotRows.js');
  const rows = rowsFromSnapshot(loadData('snapshot.json'));
  const cols = [...Object.keys(rows[0]), 'Event Time'];
  const q = (v) => (/[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);
  const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => q(c === 'Event Time' ? '2026-12-01 06:00' : r[c] ?? '')).join(','))].join('\r\n');
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'stp-')), 'STP_Locomotives.csv');
  writeFileSync(file, csv);
  return file;
}

const browser = await chromium.launch(launchOptions());
async function dispatcher() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, httpCredentials: { username: env.AUTH_USER, password: env.AUTH_PASS } });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  // only the local server; map tiles and anything else external are stubbed
  await page.route('**/*', (r) => { const u = r.request().url(); return u.startsWith(ORIGIN) || u.startsWith('data:') ? r.continue() : r.fulfill({ status: 404, body: '' }); });
  page.load = async () => { await page.goto(ORIGIN + '/'); await page.waitForFunction(() => window.dispatchApp && document.getElementById('c-all').textContent !== '0'); };
  await page.load();
  return page;
}
const state = (page) => page.evaluate(() => ({ snapshot: window.dispatchApp.app.data.meta.snapshot, source: window.dispatchApp.app.snapshotSource }));
const snapinfo = async (page) => { await page.click('#reloadbtn'); const t = await page.textContent('#snapinfo'); await page.click('#loadcancel'); return t; };

const builtIn = JSON.parse(readFileSync(path.join(root, 'data/snapshot.json'), 'utf8')).meta.snapshot;
const csv = await writeCsv();

const A = await dispatcher();
const B = await dispatcher();
check((await state(B)).source === 'built-in' && (await state(B)).snapshot === builtIn, `with nothing shared, B opens on the built-in snapshot (${builtIn})`);

// A uploads
await A.click('#reloadbtn');
await A.setInputFiles('#stpfile', csv);
await A.waitForSelector('#loader.hidden', { state: 'attached' });
await A.waitForFunction(() => window.dispatchApp.app.snapshotShared !== undefined);
const up = await state(A);
check(up.snapshot > builtIn && up.source === 'upload', `A's upload is the current snapshot (${up.snapshot})`);
check(store.has('snapshot') && JSON.parse(store.get('snapshot')).meta.snapshot === up.snapshot, 'the upload is saved on the server');
check(/shared with everyone/.test(await snapinfo(A)), 'A’s dialog says the upload is shared with everyone');
if (shots) await A.screenshot({ path: path.join(shots, 'shared-A-upload.png') });

// B, a separate browser with its own storage, reloads and gets it
await B.load();
const got = await state(B);
check(got.snapshot === up.snapshot && got.source === 'shared', `B gets A's upload after a reload (${got.snapshot}, ${got.source})`);
check(/shared with everyone/.test(await snapinfo(B)), 'B’s dialog says where it came from');
check(await B.evaluate(() => !localStorage.getItem('cn-dispatch.snapshot.v1')), 'B did not need a copy in its own browser');
if (shots) { await B.click('#reloadbtn'); await B.screenshot({ path: path.join(shots, 'shared-B-dialog.png') }); await B.click('#loadcancel'); }

// a fresh browser also gets it
const C = await dispatcher();
check((await state(C)).snapshot === up.snapshot, 'a third browser opens on the shared snapshot');

// B goes back to the built-in snapshot: for everyone
await B.click('#reloadbtn');
await B.click('[data-act="revert-snap"]');
await B.waitForFunction(() => window.dispatchApp.app.snapshotSource === 'built-in');
await B.waitForTimeout(300);
check(!store.has('snapshot'), 'reverting clears the shared snapshot on the server');
await C.load();
check((await state(C)).source === 'built-in', 'after the revert, others open on the built-in snapshot');

// without the login the API is refused
const anon = await fetch(ORIGIN + '/api/snapshot');
check(anon.status === 401, 'the API needs the login');

for (const [n, p] of [['A', A], ['B', B], ['C', C]]) check(p.errors.length === 0, `no page errors in ${n}${p.errors.length ? ': ' + p.errors.join(' | ') : ''}`);
await browser.close();
server.close();
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
