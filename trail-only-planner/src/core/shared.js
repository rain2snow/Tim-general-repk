/**
 * The planner's shared state and its accountability log (pure: runs in the browser and in the
 * Pages Function).
 *
 * The shared part of the app state is kept as keyed collections, so a change is a list of per-key
 * ops `{ coll, key, value }` (`value: null` deletes) and two planners editing different units never
 * overwrite each other:
 *   report    { current: { fileName, rows },            the loaded LMS report (raw 17-column rows)
 *               previous: { fileName, anchorDate, rows } } the report it replaced (Compare 2 Reports default)
 *   settings  { anchorDate, winterPriorityActive }
 *   shops     { SYM: ShopConfig, ... }                 pit caps, carryover, capability flags
 *   overrides { CN2323: UnitOverride, ... }            commitments, quick fixes, holds, manual shop, notes
 *   audit     { previousPlan: bundle }                 yesterday's plan for the compliance audit
 *   checks    { 'YYYY-MM-DD': check }                  next-day commitment checks (core/commitCheck.js)
 *   calls     { 'YYYY-MM-DD': calls }                  shop calls covered and the locked commitments (core/shopCalls.js)
 *
 * describeOps turns ops into log entries `{ unit, kind, text }`; with who and when added they are the
 * accountability log, and commitmentIndex / unitHistory read it back.
 */
import { SHOP_SET, SHOP_CODES, FACTORY_SHOPS, CANONICAL_HEADERS, isValidShopOverride, isValidEtaOverride, isValidPoolOverride, POOL_OVERRIDE_LABELS, DAY_SHORT_LABELS } from './constants.js';
import { checkError, describeCheck } from './commitCheck.js';
import { callsError, describeCalls } from './shopCalls.js';

export const COLLS = ['report', 'settings', 'shops', 'overrides', 'audit', 'checks', 'calls'];
const SETTINGS_KEYS = ['anchorDate', 'winterPriorityActive'];
const MAX_KEY = 60;

export const emptyShared = () => ({ report: {}, settings: {}, shops: {}, overrides: {}, audit: {}, checks: {}, calls: {} });

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The shared part of the app state, as keyed collections. */
export function toShared(st) {
  const out = emptyShared();
  if (st.rawRows && st.rawRows.length) out.report.current = { fileName: st.fileName, rows: clone(st.rawRows) };
  if (st.previousReport && st.previousReport.rows) out.report.previous = clone(st.previousReport);
  out.settings.anchorDate = st.anchorDate;
  out.settings.winterPriorityActive = Boolean(st.winterPriorityActive);
  for (const c of SHOP_CODES) if (st.shopConfigs && st.shopConfigs[c]) out.shops[c] = clone(st.shopConfigs[c]);
  for (const [id, ov] of Object.entries(st.unitOverrides || {})) out.overrides[id] = clone(ov);
  if (st.previousPlan) out.audit.previousPlan = clone(st.previousPlan);
  for (const [k, c] of Object.entries(st.commitmentChecks || {})) if (c) out.checks[k] = clone(c);
  for (const [k, c] of Object.entries(st.shopCalls || {})) if (c) out.calls[k] = clone(c);
  return out;
}

/** Back from keyed collections to app-state fields (missing parts fall back to defaults). */
export function fromShared(sh) {
  const s = sh || emptyShared();
  const shopConfigs = {};
  for (const c of SHOP_CODES) shopConfigs[c] = Object.assign({}, FACTORY_SHOPS[c], (s.shops && s.shops[c]) || {});
  const rep = s.report && s.report.current;
  return {
    fileName: rep ? rep.fileName : null,
    rawRows: rep ? rep.rows : null,
    anchorDate: (s.settings && s.settings.anchorDate) || null,
    winterPriorityActive: s.settings && typeof s.settings.winterPriorityActive === 'boolean' ? s.settings.winterPriorityActive : true,
    shopConfigs,
    unitOverrides: clone((s.overrides) || {}),
    previousPlan: (s.audit && s.audit.previousPlan) || null,
    commitmentChecks: clone(s.checks || {}),
    shopCalls: clone(s.calls || {}),
    previousReport: (s.report && s.report.previous) || null,
  };
}

/** One op per changed key, from state a to state b. */
export function diffShared(a, b) {
  const ops = [];
  for (const coll of COLLS) {
    const ca = (a && a[coll]) || {}, cb = (b && b[coll]) || {};
    const keys = new Set([...Object.keys(ca), ...Object.keys(cb)]);
    for (const key of [...keys].sort()) {
      const va = ca[key], vb = cb[key];
      if (vb === undefined) { if (va !== undefined) ops.push({ coll, key, value: null }); }
      else if (!same(va, vb)) ops.push({ coll, key, value: clone(vb) });
    }
  }
  return ops;
}

/** Apply ops to a shared state; returns a new state. Applying the same ops twice changes nothing. */
/**
 * A window that loads a new report keeps the report it had as `previous` (Compare 2 Reports). When that window was
 * behind (left open since an older report, or not synced), its `previous` is older than the report the shared plan
 * actually had. On the server the report being replaced is known, so it becomes `previous` when it is the later one.
 * -> the ops, with report.previous corrected where needed.
 */
export function rebaseReportOps(cur, ops) {
  const next = (ops || []).find((o) => o.coll === 'report' && o.key === 'current' && o.value);
  const had = cur && cur.report && cur.report.current, hadDate = cur && cur.settings && cur.settings.anchorDate;
  if (!next || !had || !hadDate || had.fileName === next.value.fileName) return ops;
  const dateOp = ops.find((o) => o.coll === 'settings' && o.key === 'anchorDate');
  const newDate = dateOp ? dateOp.value : hadDate;
  const prevOp = ops.find((o) => o.coll === 'report' && o.key === 'previous');
  const prev = prevOp ? prevOp.value : cur.report.previous;
  if (!(hadDate < newDate) || (prev && prev.anchorDate && prev.anchorDate >= hadDate)) return ops;
  const replaced = { coll: 'report', key: 'previous', value: { fileName: had.fileName, anchorDate: hadDate, rows: had.rows } };
  return [...ops.filter((o) => o !== prevOp), replaced];
}

export function applyOps(state, ops) {
  const out = clone(state || emptyShared());
  for (const c of COLLS) if (!out[c]) out[c] = {};
  for (const op of ops || []) {
    if (op.value === null || op.value === undefined) delete out[op.coll][op.key];
    else out[op.coll][op.key] = clone(op.value);
  }
  return out;
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Why an op is malformed, or ''. */
export function opError(op) {
  if (!isObj(op)) return 'Each op must be an object.';
  if (!COLLS.includes(op.coll)) return `Unknown collection "${op.coll}".`;
  if (typeof op.key !== 'string' || !op.key || op.key.length > MAX_KEY) return 'Each op needs a key.';
  const v = op.value;
  if (v === null) return '';
  switch (op.coll) {
    case 'report':
      if (op.key !== 'current' && op.key !== 'previous') return 'report key must be "current" or "previous".';
      if (!isObj(v) || typeof v.fileName !== 'string' || !Array.isArray(v.rows)) return 'report needs { fileName, rows }.';
      if (!v.rows.every((r) => Array.isArray(r) && r.length === CANONICAL_HEADERS.length && r.every((c) => typeof c === 'string'))) return `report rows must be lists of ${CANONICAL_HEADERS.length} text cells.`;
      return '';
    case 'settings':
      if (!SETTINGS_KEYS.includes(op.key)) return `Unknown setting "${op.key}".`;
      if (op.key === 'anchorDate' && !(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))) return 'anchorDate must be YYYY-MM-DD.';
      if (op.key === 'winterPriorityActive' && typeof v !== 'boolean') return 'winterPriorityActive must be true or false.';
      return '';
    case 'shops':
      if (!SHOP_SET.has(op.key)) return `Unknown shop "${op.key}".`;
      if (!isObj(v)) return 'A shop config must be an object.';
      for (const f of ['dailyServiceCap', 'carryoverOccupied', 'dailyHeavyBayCap', 'heavyCarryoverOccupied']) if (!Number.isInteger(v[f]) || v[f] < 0 || v[f] > 999) return `Invalid ${op.key}.${f}.`;
      return '';
    case 'overrides':
      if (!isObj(v)) return 'A unit override must be an object.';
      if (v.manualShopOverride !== undefined && !isValidShopOverride(v.manualShopOverride)) return `Invalid manualShopOverride "${v.manualShopOverride}".`;
      if (v.poolOverride !== undefined && !isValidPoolOverride(v.poolOverride)) return `Invalid poolOverride "${v.poolOverride}".`;
      if (v.etaWindowOverride !== undefined && !isValidEtaOverride(v.etaWindowOverride)) return `Invalid etaWindowOverride "${v.etaWindowOverride}".`;
      if (v.plannerNote !== undefined && (typeof v.plannerNote !== 'string' || v.plannerNote.length > 2000)) return 'plannerNote must be text (2,000 characters at most).';
      return '';
    case 'audit':
      if (op.key !== 'previousPlan') return 'audit key must be "previousPlan".';
      if (!isObj(v) || typeof v.anchorDate !== 'string') return 'previousPlan needs an anchorDate.';
      return '';
    case 'checks':
      return checkError(op.key, v);
    case 'calls':
      return callsError(op.key, v);
    default: return '';
  }
}

/* ------------------------------------------------------------------ the accountability log */

const SHOP_FIELDS = [
  ['dailyServiceCap', 'service pit cap'], ['carryoverOccupied', 'service carryover'],
  ['dailyHeavyBayCap', 'heavy bay cap'], ['heavyCarryoverOccupied', 'heavy carryover'],
  ['lvvrCertified', 'LVVR capable'], ['metroTransferEnabled', 'metro hub transfer'],
];
const yesNo = (v) => (v ? 'yes' : 'no');
const quote = (s) => `"${String(s).length > 120 ? String(s).slice(0, 117) + '...' : s}"`;

/** Log entries `{ unit, kind, text }` for one unit's override going from `a` to `b`. */
export function describeOverride(unit, a, b) {
  const x = a || {}, y = b || {}, out = [];
  const add = (kind, text) => out.push({ unit, kind, text });
  if (Boolean(x.confirmedAddressed) !== Boolean(y.confirmedAddressed)) add(y.confirmedAddressed ? 'COMMIT' : 'UNCOMMIT', y.confirmedAddressed ? `Committed to address ${unit}` : `Withdrew the commitment on ${unit}`);
  if (Boolean(x.verifiedQuickFix) !== Boolean(y.verifiedQuickFix)) add(y.verifiedQuickFix ? 'QUICKFIX' : 'QUICKFIX_UNDO', y.verifiedQuickFix ? `Checked the SAP long text on ${unit}: quick fix confirmed` : `Put ${unit} back on the SAP -MORE hold`);
  if (Boolean(x.holdInYardIntercept) !== Boolean(y.holdInYardIntercept)) add(y.holdInYardIntercept ? 'HOLD' : 'HOLD_UNDO', y.holdInYardIntercept ? `Held ${unit} in the shop yard before departure` : `Released the yard hold on ${unit}`);
  if ((x.manualShopOverride || '') !== (y.manualShopOverride || '')) add('SHOP', y.manualShopOverride === 'NONE' ? `Set ${unit} to not assigned (no shop)` : y.manualShopOverride === 'MP' ? `Handed ${unit} to Motive Power` : y.manualShopOverride ? `Sent ${unit} to ${y.manualShopOverride} (manual shop)` : `Returned ${unit} to the automatic shop`);
  if ((x.poolOverride || '') !== (y.poolOverride || '')) add('PLAN', y.poolOverride ? `Planned ${unit} for the ${POOL_OVERRIDE_LABELS[y.poolOverride]}` : `Returned ${unit} to the automatic plan (pit / bay)`);
  if ((x.etaWindowOverride || '') !== (y.etaWindowOverride || '')) add('ETA', y.etaWindowOverride ? `Set the ETA window on ${unit} to ${DAY_SHORT_LABELS[y.etaWindowOverride]}` : `Returned ${unit} to the report's ETA`);
  if ((x.plannerNote || '') !== (y.plannerNote || '')) add('NOTE', y.plannerNote ? `Note on ${unit}: ${quote(y.plannerNote)}` : `Cleared the note on ${unit}`);
  return out;
}

/** Log entries for ops applied to the shared state `before`. */
export function describeOps(ops, before) {
  const prev = before || emptyShared(), out = [];
  for (const op of ops) {
    const old = prev[op.coll] ? prev[op.coll][op.key] : undefined, v = op.value;
    if (op.coll === 'overrides') out.push(...describeOverride(op.key, old, v));
    else if (op.coll === 'shops') {
      const parts = [];
      for (const [f, label] of SHOP_FIELDS) {
        const a = old ? old[f] : FACTORY_SHOPS[op.key][f], b = v ? v[f] : FACTORY_SHOPS[op.key][f];
        if (a !== b) parts.push(typeof b === 'boolean' ? `${label} ${yesNo(a)} → ${yesNo(b)}` : `${label} ${a} → ${b}`);
      }
      if (parts.length) out.push({ unit: null, kind: 'CAPACITY', text: `${op.key}: ${parts.join(', ')}` });
    } else if (op.coll === 'settings') {
      if (op.key === 'anchorDate') out.push({ unit: null, kind: 'SETTING', text: `Shift date ${old || '—'} → ${v || '—'}` });
      else out.push({ unit: null, kind: 'SETTING', text: `Winter cab priority ${v ? 'on' : 'off'}` });
    } else if (op.coll === 'report' && op.key === 'previous') {
      // kept for Compare 2 Reports; the new report's own line says what was loaded
    } else if (op.coll === 'report') {
      out.push({ unit: null, kind: 'REPORT', text: v ? `Loaded report ${v.fileName} (${v.rows.length} rows)` : 'Removed the loaded report' });
    } else if (op.coll === 'audit') {
      out.push({ unit: null, kind: 'AUDIT', text: v ? `Set the ${v.anchorDate} plan as the baseline for the shift compliance audit` : 'Cleared the compliance audit baseline' });
    } else if (op.coll === 'checks') {
      if (v && !old) out.push(...describeCheck(v));   // a check is written once; trimming old ones is not logged
    } else if (op.coll === 'calls') {
      if (v) out.push(...describeCalls(op.key, old, v));   // trimming old records is not logged
    }
  }
  return out;
}

const byTime = (a, b) => String(a.at).localeCompare(String(b.at));

/** unit -> { by, at } of the commitment that is in force (the unit's last COMMIT not withdrawn since). */
export function commitmentIndex(log) {
  const idx = new Map();
  for (const e of (log || []).slice().sort(byTime)) {
    if (!e.unit) continue;
    if (e.kind === 'COMMIT') idx.set(e.unit, { by: e.by, at: e.at });
    else if (e.kind === 'UNCOMMIT') idx.delete(e.unit);
  }
  return idx;
}

/** One unit's log entries, newest first. */
export function unitHistory(log, unit) {
  return (log || []).filter((e) => e.unit === unit).sort(byTime).reverse();
}

/** Merge log entries by id (an entry without one is kept), oldest first, at most `max`. */
export function mergeLogs(a, b, max = 5000) {
  const seen = new Set(), out = [];
  for (const e of [...(a || []), ...(b || [])]) {
    if (!e) continue;
    if (e.id) { if (seen.has(e.id)) continue; seen.add(e.id); }
    out.push(e);
  }
  out.sort(byTime);
  return out.length > max ? out.slice(out.length - max) : out;
}

/** Every kind of accountability log entry; api/state rejects any other. Add a new kind here when a describe function makes one. */
export const LOG_KINDS = ['COMMIT', 'UNCOMMIT', 'QUICKFIX', 'QUICKFIX_UNDO', 'HOLD', 'HOLD_UNDO', 'SHOP', 'NOTE', 'CAPACITY', 'SETTING', 'REPORT', 'AUDIT', 'RESET',
  'CHECK', 'CHECK_CLOSED', 'CHECK_AT_SHOP', 'CHECK_IN_TRANSIT', 'CHECK_MISSED', 'CALL', 'CALL_UNDO', 'LOCK', 'ETA', 'PLAN', 'ROLLBACK'];

/** Newest log entries kept inside the shared plan's KV value, so opening the page brings who-did-what with no extra KV call. */
export const RECENT_LOG_KEEP = 500;

/** Synced plans kept on the server for ⟲ Sync history (one KV key per slot, a ring of this many). */
export const HISTORY_KEEP = 10;
/** The ring size before it grew to HISTORY_KEEP; those slots stay readable until overwritten. */
export const HISTORY_KEEP_OLD = 5;

/** A short description of a shared state for the sync history list (fits in KV key metadata). */
export function historySummary(sh) {
  const s = sh || emptyShared(), ovs = Object.values(s.overrides || {});
  return {
    file: (s.report && s.report.current && s.report.current.fileName) || null,
    date: (s.settings && s.settings.anchorDate) || null,
    committed: ovs.filter((o) => o && o.confirmedAddressed === true).length,
    notes: ovs.filter((o) => o && o.plannerNote).length,
    overrides: ovs.length
  };
}
