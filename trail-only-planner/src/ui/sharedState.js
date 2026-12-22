/**
 * Saving, sharing and logging the shift plan.
 *
 * A moment after anything changes (every mutation ends in recomputeAll, which calls noteChange), the
 * shared part of the state (core/shared.js) is diffed against the last logged copy. So every path
 * (inline buttons, Inspector, capacity matrix, JSON import, new report, Reset Shift) is caught without
 * its own hook, and a burst of keystrokes in a note becomes one change.
 *  - The change is described as accountability log entries (who, when, which unit, what) and kept in
 *    this browser; the plan itself is saved to localStorage, so a reload keeps everything.
 *  - Hosted (Cloudflare Pages with the TRAIL_KV binding): nothing is sent or fetched automatically, to keep
 *    Workers KV use low. Changes wait in this browser (kept across reloads) until the planner presses
 *    Sync: then they go to api/state as per-key ops with their log entries, other planners' changes come
 *    back and are merged under this browser's, and api/activity brings everyone's log since the last
 *    sync. The only automatic KV access is one read of api/state when the page opens.
 * View state (filters, open tab, LRC email toggles) is per browser and never shared.
 */
import { appState } from './state.js';
import { toShared, fromShared, diffShared, applyOps, describeOps, emptyShared, mergeLogs, same } from '../core/shared.js';
import { Canonicalizer } from '../core/canonicalize.js';
import { StateVault } from '../core/vault.js';
import { plannerName, identityOpen } from './identity.js';
import { savePlan, loadLog, saveLog, loadBase, saveBase, loadOutbox, saveOutbox, LOG_MAX } from './persist.js';

const API = 'api/state', LOG_API = 'api/activity';
const DEBOUNCE_MS = 1200, MAX_WAIT_MS = 5000;
const LOG_FROM_KEY = 'trail-planner.activity-from.v1';

/** 'local' (this browser only) | 'ok' | 'saving' | 'offline' */
export const sync = { hosted: false, status: 'local', at: null, error: '' };

let logged = null;     // shared state as of the last log entry
let base = null;       // hosted: the server state this browser's copy derives from (plus what it has sent)
let rev = 0;
let freshAt = 0;   // when this window last read the shared plan (page open or Sync)
let unreached = false;   // hosted, but the shared plan did not load when the page opened: the next Sync loads it
let outbox = [];       // log entries not yet sent to the server
let remote = null;     // newer server state waiting until the planner is not mid-edit
let timer = 0, firstAt = 0, pushing = false;
let hooks = { recompute: () => {}, renderSync: () => {} };

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/**
 * Hosted only: GET api/state before the app starts. -> { rev, state }; { failed: error } when the site has
 * the API but the read failed (network, timeout, server error); null when not hosted (file://, no API).
 */
export async function fetchSharedState() {
  if (!/^https?:$/.test(location.protocol)) return null;
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);   // a full report can be slow on a cold edge
    const res = await fetch(API, { cache: 'no-store', signal: ctl.signal });
    clearTimeout(t);
    const json = (res.headers.get('Content-Type') || '').includes('json');
    if (res.status >= 500) return { failed: (json && (await res.json().catch(() => ({}))).error) || `HTTP ${res.status}` };
    if (!res.ok || !json) return null;
    const body = await res.json();
    return body && typeof body.rev === 'number' ? body : { failed: 'unexpected answer' };
  } catch (err) { return { failed: err.name === 'AbortError' ? 'timed out' : (err.message || String(err)) }; }
}

/** The planner is mid-edit: typing, a dialog or a filter popover is open. Remote changes wait. */
function editing() {
  const a = document.activeElement;
  if (a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /^(text|search|number|date)$/.test(a.type)))) return true;
  if (document.querySelector('.modal-backdrop.open')) return true;
  return Boolean(appState.openMsDropdown);
}

/** Copy a shared state into the app state (keeps the view state). */
function setLocal(sh) {
  const s = fromShared(sh);
  if (s.rawRows && s.rawRows.length) {
    const changed = s.fileName !== appState.fileName || !same(s.rawRows, appState.rawRows);
    appState.rawRows = s.rawRows; appState.fileName = s.fileName;
    if (changed) { appState.outdatedStatus = Canonicalizer.checkOutdatedReport(s.fileName, s.rawRows); appState.outdatedDismissed = false; }
  }
  if (s.anchorDate) appState.anchorDate = s.anchorDate;
  appState.winterPriorityActive = s.winterPriorityActive;
  appState.shopConfigs = s.shopConfigs;
  appState.unitOverrides = StateVault.cleanOverrides(s.unitOverrides);
  appState.previousPlan = s.previousPlan;
  appState.commitmentChecks = s.commitmentChecks;
  appState.previousReport = s.previousReport;
  appState.shopCalls = s.shopCalls;
}

function appendLog(entries) {
  appState.log = mergeLogs(appState.log, entries, LOG_MAX);
  saveLog(appState.log);
}

/** The newest shared log entries that come with the plan (page open, Sync): other planners' Action Log lines. */
function takeLog(entries) {
  if (!Array.isArray(entries) || !entries.length) return;
  const before = appState.log.length;
  appendLog(entries);
  if (appState.log.length !== before && logReady) hooks.recompute({ fromSync: true, logOnly: true });
}
let logReady = false;   // the first render has happened (the page-open log needs no extra render)

/** Log this browser's changes since the last entry; returns the new entries. */
function logLocal(cur) {
  const prev = logged;
  logged = cur;
  const ops = prev ? diffShared(prev, cur) : [];
  if (!ops.length) return [];
  const at = new Date().toISOString(), by = plannerName() || 'unknown';
  const entries = describeOps(ops, prev).map((e) => ({ id: newId(), at, by, unit: e.unit, kind: e.kind, text: e.text }));
  appendLog(entries);
  return entries;
}

function flush() {
  clearTimeout(timer); timer = 0; firstAt = 0;
  const entries = logLocal(toShared(appState));
  savePlan(appState);
  if (entries.length) hooks.recompute({ fromSync: true });   // show "committed by" and the new log rows
  if (sync.hosted && entries.length) { outbox.push(...entries); saveOutbox(outbox); }
  hooks.renderSync();   // hosted: waits for the Sync button
}

async function push() {
  if (pushing) return;
  const cur = toShared(appState);
  const ops = diffShared(base, cur);
  if (!ops.length && !outbox.length) { sync.status = 'ok'; hooks.renderSync(); return; }
  pushing = true; sync.status = 'saving'; hooks.renderSync();
  const sending = outbox.slice();
  try {
    const res = await fetch(API, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ by: plannerName() || 'unknown', ops, entries: sending }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    outbox = outbox.slice(sending.length); saveOutbox(outbox);
    base = applyOps(base, ops);
    // the server state is ours plus anything others sent since our last pull
    takeLog(body.log);
    if (body.state && !same(body.state, base)) remote = { rev: body.rev, state: body.state };
    else { rev = body.rev; saveBase({ rev, state: base }); }
    sync.status = 'ok'; sync.at = new Date(); sync.error = '';
  } catch (err) {
    sync.status = 'offline'; sync.error = err.message || String(err);
  } finally {
    pushing = false;
    hooks.renderSync();
  }
  if (remote) adoptRemote();
}

/** Take a newer server state, with this browser's unsent changes on top. */
function adoptRemote() {
  if (!remote) return;
  if (editing() || identityOpen()) return;   // tried again on the next poll / change
  const { rev: r, state } = remote;
  remote = null;
  const mine = diffShared(base, toShared(appState));
  const merged = applyOps(state, mine);
  base = state; rev = r; saveBase({ rev, state: base });
  setLocal(merged);
  logged = toShared(appState);   // others' changes are in their own log entries, not ours
  savePlan(appState);
  hooks.recompute({ fromSync: true });
}

async function poll() {
  if (!sync.hosted) return;
  try {
    const res = await fetch(unreached ? API : `${API}?since=${rev}`, { cache: 'no-store' });
    if (res.status === 200) { const body = await res.json(); if (body && body.rev > rev) remote = { rev: body.rev, state: body.state || emptyShared() }; takeLog(body && body.log); }
    else if (res.status !== 204) throw new Error(`HTTP ${res.status}`);
    unreached = false; freshAt = Date.now();
    if (sync.status === 'offline') sync.status = 'ok';
  } catch (err) { sync.status = 'offline'; sync.error = err.message || String(err); }
  await pullLog();
  if (remote) adoptRemote();
  if (outbox.length || diffShared(base, toShared(appState)).length) await push();
  hooks.renderSync();
}

async function pullLog() {
  try {
    // only the days since the last pull (the first pull of a browser takes the default 14 days)
    let from = ''; try { from = localStorage.getItem(LOG_FROM_KEY) || ''; } catch { /* private mode */ }
    const today = new Date().toISOString().slice(0, 10);
    const res = await fetch(from && from <= today ? `${LOG_API}?from=${from}&to=${today}` : LOG_API, { cache: 'no-store' });
    if (!res.ok) return;
    const body = await res.json();
    if (body && Array.isArray(body.entries)) {
      const before = appState.log.length;
      appendLog(body.entries);
      if (appState.log.length !== before) hooks.recompute({ fromSync: true, logOnly: true });
      try { localStorage.setItem(LOG_FROM_KEY, today); } catch { /* private mode */ }
    }
  } catch { /* offline: the local log stays */ }
}

function schedule() {
  const now = Date.now();
  if (!firstAt) firstAt = now;
  clearTimeout(timer);
  timer = setTimeout(flush, Math.max(0, Math.min(DEBOUNCE_MS, firstAt + MAX_WAIT_MS - now)));
}

/** Called after every recompute caused by the planner. */
export function noteChange() { schedule(); }

/** Take the current state as logged without an entry (the built-in sample loaded at first start). Hosted: seeds an empty server. */
export function resetLogged() {
  logged = toShared(appState);
  if (unreached && !base) base = logged;
  savePlan(appState);
  hooks.renderSync();
}

/** Pull other planners' changes now (tests; the Sync button also sends). */
export const pollNow = () => poll();

/** Log and save pending changes in this browser now (tests, page hide). Sends nothing. */
export function flushNow() { if (timer || firstAt) flush(); return pushing ? new Promise((r) => { const t = setInterval(() => { if (!pushing) { clearInterval(t); r(); } }, 20); }) : Promise.resolve(); }

/** The Sync button: send this browser's changes, then bring everyone else's. */
let syncing = null;
export function syncNow() {
  if (!sync.hosted) return Promise.resolve();
  if (!syncing) syncing = (async () => { await flushNow(); sync.status = 'saving'; hooks.renderSync(); await poll(); })().finally(() => { syncing = null; if (sync.status === 'saving') sync.status = 'ok'; hooks.renderSync(); });
  return syncing;
}

/**
 * The Revert button: throw away this browser's unsynced changes and go back to the last synced state (the
 * shared plan as of the last Sync, or as loaded when the page opened). Sends and fetches nothing. The
 * discarded changes' log entries are dropped too. -> number of changes reverted.
 */
export function revertAll() {
  if (!sync.hosted || !base) return 0;
  clearTimeout(timer); timer = 0; firstAt = 0;   // half-typed edits go too
  const n = pendingCount();
  const dropped = new Set(outbox.map((e) => e.id));
  outbox = []; saveOutbox(outbox);
  if (dropped.size) { appState.log = appState.log.filter((e) => !dropped.has(e.id)); saveLog(appState.log); }
  remote = null;
  setLocal(base);
  logged = toShared(appState);
  savePlan(appState);
  hooks.recompute({ fromSync: true });
  hooks.renderSync();
  return n;
}

/** ⟲ History: the plans saved by the last few syncs (one KV list, only when the planner opens it). */
export async function loadHistory() {
  const res = await fetch(`${API}?history=1`, { cache: 'no-store' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}

/**
 * Make an earlier sync's plan the shared plan again (a new revision for everyone, logged on the server).
 * Refused while this window has unsynced changes, so nothing is lost without the planner seeing it.
 */
export async function rollbackTo(r) {
  if (!sync.hosted) throw new Error('Only on the hosted site.');
  await flushNow();
  if (pendingCount()) throw new Error('Sync or Revert your unsynced changes first.');
  sync.status = 'saving'; hooks.renderSync();
  try {
    const res = await fetch(`${API}?rollback=${encodeURIComponent(r)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ by: plannerName() || 'unknown' }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
    remote = null;
    base = body.state || emptyShared(); rev = body.rev; saveBase({ rev, state: base });
    takeLog(body.log);
    setLocal(base);
    logged = toShared(appState);
    savePlan(appState);
    sync.status = 'ok'; sync.at = new Date(); sync.error = '';
    await pullLog();
    hooks.recompute({ fromSync: true });
    return body.rev;
  } catch (err) {
    sync.status = 'offline'; sync.error = err.message || String(err);
    throw err;
  } finally { hooks.renderSync(); }
}

/** Hosted: unsynced changes would be lost with this window (e.g. a private window), so ask before it closes. */
let leaving = false;
export const allowLeave = () => { leaving = true; };
function warnOnLeave(e) {
  if (leaving || !sync.hosted) return;
  if (timer || firstAt) flush();
  if (!pendingCount()) return;
  e.preventDefault();
  e.returnValue = '';
}

/** Hosted: changes made here that have not been synced yet. */
export function pendingCount() {
  if (!sync.hosted) return 0;
  return Math.max(outbox.length, diffShared(base, toShared(appState)).length);
}

/**
 * Start saving / sharing. `server` is fetchSharedState()'s answer: when hosted, the server's plan
 * (with this browser's unsent changes merged on top) replaces the app state before the first render.
 */
export function initSync({ server, recompute, renderSync }) {
  hooks = { recompute, renderSync };
  appState.log = loadLog();
  if (server && !server.failed) takeLog(server.log);
  logReady = true;
  if (server && server.failed) {
    // a failed read must not turn the shared site into a private copy: show this browser's copy (or the sample)
    // and load the shared plan on the next Sync, with whatever was changed here on top
    sync.hosted = true; sync.status = 'offline'; sync.error = `The shared plan did not load (${server.failed}).`;
    unreached = true;
    outbox = loadOutbox();
    const saved = loadBase();
    // with nothing saved here, the built-in sample loads after this: it becomes the base then (resetLogged), so it is never sent as a change
    base = saved ? saved.state : (appState.rawRows.length ? toShared(appState) : null); rev = -1;
    document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') flushNow(); });
    window.addEventListener('beforeunload', warnOnLeave);
  } else if (server) {
    sync.hosted = true; sync.status = 'ok'; freshAt = Date.now();
    outbox = loadOutbox();
    const saved = loadBase();
    // changes made here before the last reload that never reached the server
    const mine = saved ? diffShared(saved.state, toShared(appState)) : [];
    if (server.state) {
      base = server.state; rev = server.rev;
      setLocal(applyOps(server.state, mine));
    } else {
      base = emptyShared(); rev = 0;   // first planner on this site: the local plan seeds it
    }
    saveBase({ rev, state: base });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') flushNow(); });
    window.addEventListener('beforeunload', warnOnLeave);
  }
  logged = toShared(appState);
}

/** Hosted: how old this window's copy of the shared plan is, in ms (Infinity when it never loaded); 0 when not hosted. */
export function copyAge() {
  if (!sync.hosted) return 0;
  return unreached || !freshAt ? Infinity : Date.now() - freshAt;
}

/** Header badge text. */
export function syncLabel() {
  if (!sync.hosted) return { text: 'Saved in this browser', cls: '' };
  if (sync.status === 'saving') return { text: 'Syncing…', cls: '' };
  if (unreached) return { text: 'Shared plan not loaded: press ⇅ Sync', cls: 'warn', hint: 'The shared plan did not load when this page opened, so this is this browser\'s copy (or the built-in sample). Press ⇅ Sync to load it; changes made here are kept on top.' };
  if (sync.status === 'offline') return { text: 'Sync failed: changes kept here', cls: 'warn' };
  const n = pendingCount(), t = sync.at ? sync.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  if (n) return { text: `${n} change${n === 1 ? '' : 's'} not synced`, cls: 'warn', hint: 'Only this window has them. Press ⇅ Sync to share them; other windows see them after their own Sync or a reload.' };
  return { text: `Shared with everyone${t ? ' · synced ' + t : ''}`, cls: 'ok' };
}
