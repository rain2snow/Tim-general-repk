/**
 * Shared dispatcher state and change log on the hosted console, end to end: a local server runs the
 * real Pages Functions over an in-memory KV (tests/e2e/pages.mjs). Dispatcher A assigns a unit, plans
 * a deadhead, writes a queue note and edits the captive plan; dispatcher B, in a separate browser,
 * gets all of it on load, then A's next changes through the 30 s poll without reloading. B's change
 * reaches A, both change logs and A's turnover list who did what, and a session import propagates.
 *   node tests/e2e/shared-state.mjs [screenshotDir]      (after npm run build)
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { startPages } from './pages.mjs';
import { launchOptions } from './launch.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const shots = process.argv[2];
let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };

const { origin: ORIGIN, env, kv, close } = await startPages(root);
const server = () => JSON.parse(kv.values.get('state') || '{"rev":0,"state":null}');
const logLines = () => [...kv.values.keys()].filter((k) => k.startsWith('log:')).sort().flatMap((k) => { const e = JSON.parse(kv.values.get(k)); return e.lines.map((l) => ({ by: e.by, l })); });
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; }

const snap = JSON.parse(readFileSync(path.join(root, 'data/snapshot.json'), 'utf8'));
const avail = snap.fleet.filter((f) => f.desig === 'Available' && !f.hhp && !/^(YBU|HBU|CALF)/.test(f.model) && f.k !== 'HALIFAX|NS' && f.k !== 'EDMONTON|AB');
const [U1, U2, U3, U4, U5] = avail.map((f) => f.loco);
const builtinBrantford = JSON.parse(readFileSync(path.join(root, 'data/static-plan.json'), 'utf8')).plan.find((s) => s.k === 'BRANTFORD|ON').required;

const browser = await chromium.launch(launchOptions());
async function dispatcher(name) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 }, httpCredentials: { username: env.AUTH_USER, password: env.AUTH_PASS } });
  await ctx.addInitScript(() => {
    localStorage.setItem('cn-dispatch.prio-pane.v1', '"queue"');   // the hub queue, to type a note in it
  });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.route('**/*', (r) => { const u = r.request().url(); return u.startsWith(ORIGIN) || u.startsWith('data:') ? r.continue() : r.fulfill({ status: 404, body: '' }); });
  page.load = async () => { await page.goto(ORIGIN + '/'); await page.waitForFunction(() => window.dispatchApp && document.getElementById('c-all').textContent !== '0'); };
  await page.load();
  await page.fill('#shift-gate #shift-by', name); await page.click('#shift-start');   // the start-shift gate
  return page;
}
const fire = (page, type, detail) => page.evaluate(([t, d]) => document.dispatchEvent(new CustomEvent(t, { detail: d })), [type, detail]);
const view = (page) => page.evaluate(() => {
  const a = window.dispatchApp.app;
  return { asg: a.assignments, dh: a.deadheads, planEdited: !!a.planEdited, brantford: a.stationsByKey['BRANTFORD|ON'].required, store: a.store.entries(), view: document.querySelector('#vtab button.on').dataset.view };
});
const pullNow = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));   // the tab came back into view
const changeLog = async (page) => {
  await page.click('#vtab button[data-view="fleet"]');
  await page.waitForSelector('#changelog .cl-tbl', { timeout: 10000 });
  return page.$$eval('#changelog .cl-tbl tbody tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent)));
};

/* ---------------- dispatcher A: start a shift, then change things ---------------- */
const A = await dispatcher('Dispatcher A');
check(server().rev === 0, 'nothing is shared yet');

await fire(A, 'dispatch:assign', { loco: U1, k: 'HALIFAX|NS', note: 'cover the yard job', station: null });
await fire(A, 'dispatch:deadhead', { action: 'add', locos: [U2], to: 'EDMONTON|AB', eta: '12/08 06:00', note: 'on A461', station: null });
// a queue note, typed key by key
await A.evaluate(() => document.querySelectorAll('#queue .hubgrp.collapsed .hubh').forEach((h) => h.click()));
const ta = A.locator('#queue .item[data-aid] .qta').first();
const aid = await ta.evaluate((el) => el.closest('[data-aid]').dataset.aid);
await ta.pressSequentially('Two SD40 from Clover Bar', { delay: 15 });
// captive plan: Brantford job 1 needs one unit fewer
await A.click('#vtab button[data-view="plan"]');
await A.fill('#pl-q', 'BRANTFORD'); await A.click('#pl-table tr[data-k="BRANTFORD|ON"]');
const cnt = A.locator('.pe-ty input[data-f="count"]').first();
const newCount = +(await cnt.inputValue()) - 1;
await cnt.fill(String(newCount)); await cnt.press('Tab');
await A.click('[data-act="apply"]');

const synced = await until(() => {
  const s = server().state;
  return s && s.assignments[U1] && s.deadheads[U2] && s.actionPlans[aid] === 'Two SD40 from Clover Bar' && s.plan
    && s.plan.plan.find((x) => x.k === 'BRANTFORD|ON').required === builtinBrantford - 1;
});
check(synced, `A's assignment, deadhead, queue note and plan edit reach the server (rev ${server().rev})`);
check(!server().state.plan.shops, 'the shared plan leaves out the built-in shop list');
const noteLines = logLines().filter((x) => x.l.startsWith('Plan note on'));
check(noteLines.length === 1 && noteLines[0].l.endsWith(': Two SD40 from Clover Bar'), `the note typed key by key is one change in the log: "${noteLines.map((x) => x.l).join(' | ')}"`);
check(logLines().every((x) => x.by === 'Dispatcher A'), 'every server log entry names Dispatcher A');

/* ---------------- dispatcher B opens the console: everything is there ---------------- */
const B = await dispatcher('Dispatcher B');
const b0 = await view(B);
check(b0.asg[U1] && b0.asg[U1].k === 'HALIFAX|NS' && b0.dh[U2] && b0.dh[U2].to === 'EDMONTON|AB', `B on load: ${U1} assigned to Halifax, ${U2} deadheading to Edmonton`);
check(b0.store[aid] === 'Two SD40 from Clover Bar', `B on load: the queue note on ${aid}`);
check(b0.planEdited && b0.brantford === builtinBrantford - 1, `B on load: the edited captive plan (Brantford ${builtinBrantford} → ${b0.brantford})`);
check(await B.evaluate(([u]) => JSON.parse(localStorage.getItem('cn-dispatch.assignments.v1'))[u] && !!localStorage.getItem('cn-dispatch.captive-plan.v1'), [U1]),
  'B keeps the shared state in its own storage as the offline copy');
check(await B.evaluate((t) => document.querySelector(`#queue [data-aid="${CSS.escape(t)}"] .qta`).value === 'Two SD40 from Clover Bar', aid), 'B’s queue shows the note');

/* ---------------- A changes more; B gets it from the poll, without reloading ---------------- */
await B.click('#vtab button[data-view="fleet"]');
const revBefore = server().rev;
await A.click('#vtab button[data-view="console"]');
await fire(A, 'dispatch:assign', { loco: U3, k: '', note: '', station: null });                 // release
await A.evaluate(() => document.querySelectorAll('#queue .hubgrp.collapsed .hubh').forEach((h) => h.click()));
await A.check(`#queue [data-aid="${aid}"] .qdone input`);                                       // resolved
check(await until(() => server().rev > revBefore && server().state.assignments[U3] && server().state.actionPlans[aid + ':done'] === '1'), 'A’s release and done flag reach the server');
const t0 = Date.now();
await B.waitForFunction(([u, t]) => { const a = window.dispatchApp.app; return a.assignments[u] && a.assignments[u].k === '' && a.store.get(t + ':done') === '1'; }, [U3, aid], { timeout: 40000 });
const b1 = await view(B);
check(true, `B gets A's release of ${U3} and the done flag from the poll, ${((Date.now() - t0) / 1000).toFixed(0)} s later, no reload`);
check(b1.view === 'fleet', 'B stays on the Fleet tab while it updates');
check(await B.$eval('.asg-panel', (p) => p.textContent.includes('released')), 'B’s Fleet tab lists the released unit');

/* ---------------- B's change reaches A ---------------- */
await B.click(`[data-dh-undo="${U2}"]`);
check(await until(() => !server().state.deadheads[U2]), `B cancels the deadhead of ${U2}: on the server`);
await pullNow(A);
await A.waitForFunction((u) => !window.dispatchApp.app.deadheads[u], U2, { timeout: 10000 });
check(true, 'A sees B’s cancellation');
const revSettled = server().rev;
await A.waitForTimeout(3000);
check(server().rev === revSettled, `no echo: taking in B's change does not send it back (rev stays ${revSettled})`);

/* ---------------- change logs and the turnover ---------------- */
for (const [name, p] of [['A', A], ['B', B]]) {
  const rows = await changeLog(p);
  const has = (who, re) => rows.some(([, w, t]) => w === who && re.test(t));
  check(has('Dispatcher A', new RegExp(`^Assigned ${U1} to HALIFAX, NS · cover the yard job$`)) && has('Dispatcher A', /^Captive plan edited \(1 location: BRANTFORD, ON changed\)$/)
    && has('Dispatcher A', new RegExp(`^Marked done: `)) && has('Dispatcher B', new RegExp(`^Cancelled deadhead ${U2}$`)) && rows.every(([at]) => /\d{1,2}:\d{2}/.test(at)),
  `${name}'s change log lists both dispatchers' changes with who and when (${rows.length} rows)`);
}
if (shots) await A.screenshot({ path: path.join(shots, 'shared-state-change-log.png') });
await A.selectOption('#changelog .cl-who', 'Dispatcher B');
check((await A.$$eval('#changelog .cl-tbl tbody tr', (trs) => trs.map((tr) => tr.children[1].textContent))).every((w) => w === 'Dispatcher B'), 'the who filter shows one dispatcher');
await A.selectOption('#changelog .cl-who', '');

await A.click('#shiftchip');
await A.waitForFunction(() => /\(Dispatcher B\)/.test(document.getElementById('shift-preview').textContent), null, { timeout: 10000 });
const turnover = await A.textContent('#shift-preview');
check(turnover.includes(`Assigned ${U1} to HALIFAX, NS`) && turnover.includes(`Cancelled deadhead ${U2} (Dispatcher B)`) && turnover.includes(`Released ${U3}`),
  'A’s turnover lists the moves since the shift began, from both dispatchers');
if (shots) await A.screenshot({ path: path.join(shots, 'shared-state-turnover.png') });
await A.click('.px-dlg [data-close]');

await B.click('#reloadbtn');
const line = await B.textContent('#syncinfo');
check(/^Changes shared with everyone · last sync \d{1,2}:\d{2}/.test(line.trim()), `B's ⇅ dialog: "${line.trim()}"`);
check(/saved for everyone automatically/.test(await B.textContent('#ho-sub')), 'the ⇅ dialog says changes are saved for everyone, files are for offline handoff');
if (shots) await B.screenshot({ path: path.join(shots, 'shared-state-sync-line.png') });

/* ---------------- a session import (Replace) applies for everyone ---------------- */
const file = path.join(mkdtempSync(path.join(tmpdir(), 'sess-')), 'dispatch-session.json');
writeFileSync(file, JSON.stringify({ app: 'cn-locomotive-dispatch', kind: 'session', version: 1, exportedAt: new Date().toISOString(), by: 'Night desk', note: '',
  settings: { theme: 'light', demandDay: null }, plan: null, assignments: { [U4]: { k: 'MONCTON|NB', note: 'from file', at: new Date().toISOString() } },
  deadheads: {}, consists: [], swaps: [], actionPlans: {}, snapshot: null }));
await B.setInputFiles('#ho-file', file);
check(/applies to everyone/.test(await B.textContent('#ho-preview')) && (await B.textContent('[data-ho="apply"]')) === 'Apply for everyone', 'the import preview says it applies to everyone');
await B.click('[data-ho="apply"]');
check(await until(() => { const s = server().state; return s.plan === null && Object.keys(s.assignments).join() === U4 && !Object.keys(s.actionPlans).length; }),
  'Replace: the server now holds exactly the imported session');
await B.click('#loadcancel');
await pullNow(A);
await A.waitForFunction((u) => Object.keys(window.dispatchApp.app.assignments).join() === u, U4, { timeout: 10000 });
const a2 = await view(A);
check(!a2.planEdited && a2.brantford === builtinBrantford && !Object.keys(a2.store).length, 'A gets the imported session: built-in plan, no notes');
check(logLines().some((x) => x.by === 'Dispatcher B' && x.l === 'Imported a session file from Night desk (replace)'), 'the import is in the change log');

/* ---------------- a change made just before a reload is still sent ---------------- */
await fire(A, 'dispatch:assign', { loco: U5, k: 'HALIFAX|NS', note: '', station: null });
await A.load();   // before the sync fires
check((await view(A)).asg[U5] && await until(() => !!server().state.assignments[U5]), `A reloads right after assigning ${U5}: kept, and sent after the reload`);

/* ---------------- A hands over: the turnover is kept for everyone ---------------- */
await A.click('#shiftchip');
await A.fill('#shift-note', 'Watch Halifax tonight.');
const [txt] = await Promise.all([A.waitForEvent('download'), A.click('#shift-export')]);
check(/^turnover_.*_Dispatcher-A.txt$/.test(txt.suggestedFilename()) && await A.isVisible('#shift-gate'), `A's handover downloads ${txt.suggestedFilename()} and returns A to the start-shift gate`);
check(await until(() => { const t = JSON.parse(kv.values.get('turnovers') || '[]'); return t.length === 1 && t[0].by === 'Dispatcher A' && t[0].text.endsWith('NOTE\nWatch Halifax tonight.'); }),
  'the turnover is saved on the server (api/turnovers)');
const C = await dispatcher('Dispatcher C');   // another computer
await C.waitForSelector('.px-inbox', { state: 'attached', timeout: 10000 });
check((await C.textContent('.px-inbox h4')).startsWith('Turnover from Dispatcher A') && (await C.textContent('.px-inbox pre')).endsWith('Watch Halifax tonight.'),
  'C, on another browser, gets A’s turnover at the top of ★ Priorities');
await C.evaluate(() => localStorage.removeItem('cn-dispatch.shift.v1')); await C.load();
check((await C.textContent('#shift-gate details summary b')) === 'Dispatcher A', 'and in the start-shift gate’s recent turnovers');

/* ---------------- the API needs the login ---------------- */
const anon = await Promise.all([fetch(ORIGIN + '/api/state'), fetch(ORIGIN + '/api/log'), fetch(ORIGIN + '/api/turnovers'), fetch(ORIGIN + '/api/state', { method: 'PATCH', body: '{"ops":[]}' })]);
check(anon.every((r) => r.status === 401), 'api/state, api/log and api/turnovers refuse requests without the login');

for (const [n, p] of [['A', A], ['B', B], ['C', C]]) check(p.errors.length === 0, `no page errors in ${n}${p.errors.length ? ': ' + p.errors.join(' | ') : ''}`);
await browser.close();
close();
console.log(failures ? `\n${failures} FAILED` : '\nall passed');
process.exit(failures ? 1 : 0);
