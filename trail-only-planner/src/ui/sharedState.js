/**
 * Saving, sharing and logging the shift plan.
 *
 * A moment after anything changes (every mutation ends in recomputeAll, which calls noteChange), the
 * shared part of the state (core/shared.js) is diffed against the last logged copy. So every path
 * (inline buttons, Inspector, capacity matrix, JSON import, new report, Reset Shift) is caught without
 * its own hook, and a burst of keystrokes in a note becomes one change.
 *  - The change is described as accountability log entries (who, when, which unit, what) and kept in
 *    this browser; the plan itself is saved to localStorage, so a reload keeps everything.
 *  - Hosted (Cloudflare Pages with the TRAIL_KV binding): the change goes to api/state as per-key ops
 *    with its log entries. The answer, and a poll every 30 s, bring other planners' changes; this
 *    browser's unsent changes are merged on top of them. api/activity brings everyone's log.
 * View state (filters, open tab, LRC email toggles) is per browser and never shared.
 */
import { appState } from './state.js';
import { toShared, fromShared, diffShared, applyOps, describeOps, emptyShared, mergeLogs, same } from '../core/shared.js';
import { Canonicalizer } from '../core/canonicalize.js';
import { StateVault } from '../core/vault.js';
import { plannerName, identityOpen } from './identity.js';
import { savePlan, loadLog, saveLog, loadBase, saveBase, loadOutbox, saveOutbox, LOG_MAX } from './persist.js';

const API = 'api/state', LOG_API = 'api/activity';
const DEBOUNCE_MS = 1200, MAX_WAIT_MS = 5000, POLL_MS = 30000;

/** 'local' (this browser only) | 'ok' | 'saving' | 'offline' */
export const sync = { hosted: false, status: 'local', at: null, error: '' };

let logged = null;     // shared state as of the last log entry
let base = null;       // hosted: the server state this browser's copy derives from (plus what it has sent)
let rev = 0;
let outbox = [];       // log entries not yet sent to the server
let remote = null;     // newer server state waiting until the planner is not mid-edit
let timer = 0, firstAt = 0, pushing = false;
let hooks = { recompute: () => {}, renderSync: () => {} };

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Hosted only: GET api/state before the app starts. -> { rev, state } or null (not hosted / no server). */
export async function fetchSharedState() {
  if (!/^https?:$/.test(location.protocol)) return null;
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 5000);
    const res = await fetch(API, { cache: 'no-store', signal: ctl.signal });
    clearTimeout(t);
    if (!res.ok || !(res.headers.get('Content-Type') || '').includes('json')) return null;
    const body = await res.json();
    return body && typeof body.rev === 'number' ? body : null;
  } catch { return null; }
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
}

function appendLog(entries) {
  appState.log = mergeLogs(appState.log, entries, LOG_MAX);
  saveLog(appState.log);
}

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
  if (!sync.hosted) { hooks.renderSync(); return; }
  if (entries.length) { outbox.push(...entries); saveOutbox(outbox); }
  push();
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
  else if (diffShared(base, toShared(appState)).length) schedule();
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
  if (mine.length) schedule();
}

async function poll() {
  if (!sync.hosted) return;
  try {
    const res = await fetch(`${API}?since=${rev}`, { cache: 'no-store' });
    if (res.status === 200) { const body = await res.json(); if (body && body.rev > rev) remote = { rev: body.rev, state: body.state || emptyShared() }; }
    else if (res.status !== 204) throw new Error(`HTTP ${res.status}`);
    if (sync.status === 'offline') sync.status = 'ok';
  } catch (err) { sync.status = 'offline'; sync.error = err.message || String(err); }
  await pullLog();
  if (remote) adoptRemote();
  if (outbox.length || diffShared(base, toShared(appState)).length) push();
  hooks.renderSync();
}

async function pullLog() {
  try {
    const res = await fetch(LOG_API, { cache: 'no-store' });
    if (!res.ok) return;
    const body = await res.json();
    if (body && Array.isArray(body.entries)) {
      const before = appState.log.length;
      appendLog(body.entries);
      if (appState.log.length !== before) hooks.recompute({ fromSync: true, logOnly: true });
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
  savePlan(appState);
  if (sync.hosted && diffShared(base, logged).length) schedule();
}

/** Pull other planners' changes now (tests; otherwise every 30 s and when the tab becomes visible). */
export const pollNow = () => poll();

/** Write pending changes now (tests, page hide). */
export function flushNow() { if (timer || firstAt) flush(); return pushing ? new Promise((r) => { const t = setInterval(() => { if (!pushing) { clearInterval(t); r(); } }, 20); }) : Promise.resolve(); }

/**
 * Start saving / sharing. `server` is fetchSharedState()'s answer: when hosted, the server's plan
 * (with this browser's unsent changes merged on top) replaces the app state before the first render.
 */
export function initSync({ server, recompute, renderSync }) {
  hooks = { recompute, renderSync };
  appState.log = loadLog();
  if (server) {
    sync.hosted = true; sync.status = 'ok';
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
    setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') poll(); else flushNow(); });
    pullLog();
  }
  logged = toShared(appState);
  if (sync.hosted && diffShared(base, logged).length) schedule();
}

/** Header badge text. */
export function syncLabel() {
  if (!sync.hosted) return { text: 'Saved in this browser', cls: '' };
  if (sync.status === 'saving') return { text: 'Saving…', cls: '' };
  if (sync.status === 'offline') return { text: 'Offline: changes kept, retrying', cls: 'warn' };
  const t = sync.at ? sync.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  return { text: `Shared with everyone${t ? ' · saved ' + t : ''}`, cls: 'ok' };
}
