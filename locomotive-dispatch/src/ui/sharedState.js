/**
 * Shared dispatcher state on the hosted console, and the change log.
 *
 * A moment after anything changes, the shared part of the session (core/changes.js) is diffed
 * against the last copy, so every mutation path (popups, queue, Priorities fixes, plan edits, session
 * imports, clear-all) is caught without its own hook, and a burst of keystrokes is one change.
 *  - The change goes into this browser's change log (always, also opened from disk).
 *  - Hosted: it is sent to api/state as per-key ops with its log lines. The answer, and a poll every
 *    30 s, bring other dispatchers' changes; this browser's unsent changes are merged on top of them.
 * localStorage stays the offline copy. Theme and demand day are per browser and never shared.
 *
 * `base` is the server state this browser's copy derives from, plus the ops it has sent; it is kept in
 * localStorage, so a change made just before a reload (or while offline) is still sent afterwards.
 */
import { toShared, fromShared, diffState, applyOps, describeOps, emptyState, same } from '../core/changes.js';
import { ACTION_KEY_RE } from '../core/store.js';
import { app, on, emit } from './state.js';
import { hosted } from './snapshotStore.js';
import { saveAssignments } from './assignStore.js';
import { saveDeadheads, saveConsists, saveSwaps } from './opsStore.js';
import { savePlan, clearSavedPlan } from './planStore.js';
import { loadShift, loadLastBy } from './shiftStore.js';
import { currentSession, setData, analyzeWithPlan } from './app.js';
import { place, hubName } from './console/priorities.js';
import { showView, currentView } from './views/navigation.js';
import { hasUnsavedPlanEdits } from './views/planView.js';

const API = 'api/state', LOG_API = 'api/log';
const LOG_KEY = 'cn-dispatch.change-log.v1', BASE_KEY = 'cn-dispatch.sync-base.v1';
const LOG_MAX = 5000, DEBOUNCE_MS = 1200, MAX_WAIT_MS = 5000, POLL_MS = 30000, LOG_CACHE_MS = 60000;
const ANALYSED = ['plan', 'assignments', 'deadheads', 'consists', 'swaps'];

/** For the ⇅ dialog and header: status 'local' (opened from disk) | 'ok' | 'saving' | 'offline'. */
export const sync = { status: 'local', at: null, error: '' };

let base = null;      // hosted: { plan, assignments, … } as on the server, plus the ops sent since
let rev = 0;          // the server revision `base` came from
let remote = null;    // { rev, state }: newer server state, merged in once the dispatcher is not mid-edit
let logged = null;    // the state as of this browser's last change-log entry
let extra = [];       // log-only lines waiting to be sent (snapshot uploaded / reverted, session imported)
let pushing = false, timer = 0, firstAt = 0;
let localLog = null, logCache = null;

const local = () => toShared(currentSession());
const known = () => Math.max(rev, remote ? remote.rev : 0);
const who = () => { const s = loadShift(); return (s && s.by) || loadLastBy() || 'unknown'; };
const linesFor = (ops, prev) => describeOps(ops, prev, { place, hubName, builtinPlan: app.reference.plan });

/** Where dispatcher changes are kept, for labels: 'shared with everyone' | 'saved in this browser'. */
export const savedWhere = () => (hosted() ? 'shared with everyone' : 'saved in this browser');

/* ------------------------------------------------------------------ this browser's change log */
function readLog() {
  if (!localLog) {
    try { const v = JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); localLog = Array.isArray(v) ? v : []; } catch { localLog = []; }
  }
  return localLog;
}
function appendLog(lines) {
  const log = readLog();
  log.push({ at: new Date().toISOString(), by: who(), lines });
  if (log.length > LOG_MAX) log.splice(0, log.length - LOG_MAX);
  try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); } catch { /* storage full: kept for this visit */ }
}
/** Log this browser's changes since the last entry. Returns the current state. */
function logLocal() {
  const cur = local();
  const ops = logged ? diffState(logged, cur) : [];
  if (ops.length) appendLog(linesFor(ops, logged));
  logged = cur;
  return cur;
}

/* ------------------------------------------------------------------ applying a state to this browser */
const loadBase = () => { try { const v = JSON.parse(localStorage.getItem(BASE_KEY) || 'null'); return v && v.state ? v : null; } catch { return null; } };
const saveBase = () => { try { localStorage.setItem(BASE_KEY, JSON.stringify({ rev, state: base })); } catch { /* storage full */ } };

/** Make `state` this browser's dispatcher state (app fields, localStorage, action plans); no re-render. */
function setLocal(state) {
  const s = fromShared(JSON.parse(JSON.stringify(state)));
  app.assignments = s.assignments; saveAssignments(s.assignments);
  app.deadheads = s.deadheads; saveDeadheads(s.deadheads);
  app.consists = s.consists; saveConsists(s.consists);
  app.swaps = s.swaps; saveSwaps(s.swaps);
  if (s.plan) { app.plan = { ...s.plan, shops: app.reference.plan.shops }; app.planEdited = true; savePlan(app.plan); }
  else { app.plan = app.reference.plan; app.planEdited = false; clearSavedPlan(); }
  const old = app.store.entries(ACTION_KEY_RE);
  Object.keys(old).forEach((k) => { if (!(k in s.actionPlans)) app.store.remove(k); });
  Object.entries(s.actionPlans).forEach(([k, v]) => { if (old[k] !== v) app.store.set(k, v); });
}

/** Show another dispatcher's changes: re-analyse only when they change the counts, keep the open view. */
function adopt(merged, cur) {
  const view = currentView();
  setLocal(merged);
  if (ANALYSED.some((c) => !same(merged[c], cur[c]))) setData(analyzeWithPlan());
  if (!same(merged.plan, cur.plan)) emit('plan');   // before the plan view rebuilds its draft
  if (view !== 'console') showView(view);
  emit('assign'); emit('plans');
}

/** A text field, dialog or map popup is in use: merging now would re-render under the dispatcher. */
function editing() {
  const el = document.activeElement;
  if (el && (el.isContentEditable || /^(TEXTAREA|SELECT)$/.test(el.tagName)
    || (el.tagName === 'INPUT' && !/^(checkbox|radio|button|submit|file|range|color)$/.test(el.type)))) return true;
  return !!document.querySelector('.px-modal, #swapdlg.show, .leaflet-popup');
}

/** Merge newer server state under this browser's unsent changes, unless the dispatcher is mid-edit. */
function tryAdopt() {
  if (!remote || editing()) return;
  const cur = logLocal();                                  // this browser's own changes are logged as its own
  const mine = base ? diffState(base, cur) : [];
  const merged = applyOps(remote.state, mine);
  if (!same(merged.plan, cur.plan) && hasUnsavedPlanEdits()) return;   // don't drop a plan draft
  base = remote.state; rev = remote.rev; remote = null; logCache = null;
  saveBase();
  if (!same(merged, cur)) adopt(merged, cur);
  logged = merged;
  if (mine.length) schedule();
}

/* ------------------------------------------------------------------ talking to the server */
function setStatus(status, error = '') {
  sync.status = status; sync.error = error;
  if (status === 'ok') sync.at = new Date();
  const btn = document.getElementById('reloadbtn');
  if (btn) {
    btn.dataset.title = btn.dataset.title || btn.title;
    btn.classList.toggle('sync-off', status === 'offline');
    btn.title = status === 'offline' ? `Changes not shared yet (${error}) · ${btn.dataset.title}` : btn.dataset.title;
  }
  emit('sync');
}

async function push(keepalive = false) {
  if (pushing || !base) return;
  const ops = diffState(base, local());
  if (!ops.length && !extra.length) return;
  const sent = extra.length;
  const body = JSON.stringify({ by: who(), ops, lines: [...extra, ...linesFor(ops, base)] });
  pushing = true;
  setStatus('saving');
  try {
    const res = await fetch(API, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body, keepalive: keepalive && body.length < 60000 });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const out = await res.json();
    base = applyOps(base, ops); extra = extra.slice(sent); logCache = null;
    if (out && out.state && out.rev > known()) remote = { rev: out.rev, state: out.state };
    saveBase();
    setStatus('ok');
  } catch (err) {
    setStatus('offline', err.message || 'network error');   // kept: sent again on the next poll
    return;
  } finally { pushing = false; }
  tryAdopt();
  if (extra.length || diffState(base, local()).length) schedule();   // changed while it was being sent
}

async function pull() {
  try {
    const res = await fetch(`${API}?since=${known()}`, { cache: 'no-store' });
    if (res.status !== 204) {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const out = await res.json();
      if (out && out.state && out.rev > known()) remote = { rev: out.rev, state: out.state };
      else if (out && !out.state && !base) base = emptyState();   // nothing shared yet: send this browser's
    }
    setStatus('ok');
  } catch (err) { setStatus('offline', err.message || 'network error'); return; }
  tryAdopt();
  push();
}

function tick() {
  timer = 0; firstAt = 0;
  logLocal();
  if (!hosted()) return;
  tryAdopt();
  push();
}

/** Sync a moment after the last change (at most 5 s after the first of a burst). */
function schedule() {
  const now = Date.now();
  if (!firstAt) firstAt = now;
  clearTimeout(timer);
  timer = setTimeout(tick, now - firstAt >= MAX_WAIT_MS ? 0 : DEBOUNCE_MS);
}

/** Log pending changes now and, hosted, send them (resolves when sent or failed). */
export function flushChanges(keepalive = false) {
  clearTimeout(timer); timer = 0; firstAt = 0;
  logLocal();
  return hosted() ? push(keepalive) : Promise.resolve();
}

/** A change that is not in the dispatcher state (snapshot uploaded / reverted, session imported). */
export function logEvent(line) {
  appendLog([line]);
  if (hosted()) { extra.push(line); schedule(); }
}

/** The shared state, or null (not hosted, no answer within `ms`, or no KV). { rev: 0, state: null } when nothing is shared yet. */
export async function fetchSharedState(ms = 5000) {
  if (!hosted()) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(API, { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) return null;
    const v = await res.json();
    return v && typeof v.rev === 'number' ? v : null;
  } catch { return null; } finally { clearTimeout(t); }
}

/**
 * Call once the app has loaded this browser's copy, before the first render. Hosted, the shared
 * state wins, plus any change this browser made that never reached the server.
 */
export function initSharedState(shared) {
  if (hosted()) {
    const saved = loadBase();
    if (shared) {
      rev = shared.rev || 0;
      if (shared.state) {
        const cur = local();
        const merged = applyOps(shared.state, saved ? diffState(saved.state, cur) : []);
        if (!same(merged, cur)) setLocal(merged);
        base = shared.state;
      } else base = emptyState();            // nothing shared yet: this browser's changes go first
      saveBase();
      setStatus('ok');
    } else {
      base = saved ? saved.state : null; rev = saved ? saved.rev : 0;
      setStatus('offline', 'the server did not answer');
    }
    setInterval(() => { if (!document.hidden) pull(); }, POLL_MS);
    document.addEventListener('visibilitychange', () => { if (document.hidden) flushChanges(true); else pull(); });
    document.addEventListener('focusout', () => setTimeout(() => { if (remote) tryAdopt(); }, 0));
  }
  logged = local();
  ['assign', 'plans', 'plan', 'import', 'snapshot'].forEach((e) => on(e, schedule));
  document.addEventListener('input', () => { if (timer) schedule(); }, true);   // typing holds a pending sync back (5 s at most)
  addEventListener('pagehide', logLocal);
}

/* ------------------------------------------------------------------ reading the change log */
const inRange = (e, since, until) => (!since || e.at >= since) && (!until || e.at < until);

/** This browser's change-log entries ({ at, by, lines }) in [since, until) (ISO times), oldest first, as logged so far. */
export function localChangeLog({ since, until } = {}) {
  return readLog().filter((e) => inRange(e, since, until));
}

/**
 * Change-log entries in [since, until), oldest first: everyone's on the hosted console (api/log),
 * otherwise, or when the server can't be reached, this browser's. -> { entries, shared, error? }
 */
export async function loadChangeLog({ since, until } = {}) {
  await flushChanges();
  if (!hosted()) return { entries: localChangeLog({ since, until }), shared: false };
  const key = `${since}|${until}`;
  if (logCache && logCache.key === key && Date.now() - logCache.t < LOG_CACHE_MS) return logCache.out;
  const day = (iso) => iso.slice(0, 10);
  const from = day(since || new Date(Date.now() - 864e5).toISOString());
  const to = day(until ? new Date(Date.parse(until) - 1).toISOString() : new Date().toISOString());
  try {
    const res = await fetch(`${LOG_API}?from=${from}&to=${to < from ? from : to}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const out = { entries: (await res.json()).entries.filter((e) => inRange(e, since, until)), shared: true };
    logCache = { key, t: Date.now(), out };
    return out;
  } catch (err) {
    return { entries: localChangeLog({ since, until }), shared: false, error: err.message || 'network error' };
  }
}
