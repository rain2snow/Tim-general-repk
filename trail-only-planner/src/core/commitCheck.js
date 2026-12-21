/**
 * Next-day commitment check. When the next day's report is loaded, every locomotive that was
 * committed on the previous report is scored against the new one:
 *   CLOSED   no longer on the report (the defect was closed in SAP-PM)
 *   AT_SHOP  still on the report, but sitting at the shop it was committed to (being worked)
 *   IN_TRANSIT still on a train to that shop that has not arrived yet (late): not counted as missed
 *   MISSED   still on the report and not at that shop
 * A check is kept per new report date (shared collection `checks`, key YYYY-MM-DD), so the
 * Accountability view can show each day's result, a per-planner track record and how many days in a
 * row a unit has been missed. Pure: runs in the browser, in Node and in the Pages Function.
 */
import { isPhysicallyAtShop } from './allocate.js';
import { csvEscape, formatStationDisplay, humanActionLabel } from './format.js';

export const CHECK_OUTCOMES = ['CLOSED', 'AT_SHOP', 'IN_TRANSIT', 'MISSED'];
export const CHECK_LABELS = { CLOSED: 'Closed', AT_SHOP: 'At shop, not closed yet', IN_TRANSIT: 'Train not arrived yet (not counted)', MISSED: 'Missed' };
export const CHECKS_KEEP = 30;
const MAX_RESULTS = 2000;

/**
 * The commitments in force on the current report, before the next report replaces it, or null when
 * there are none. `commitments` is commitmentIndex(log) (unit -> { by, at }).
 */
export function snapshotCommitments({ units, commitments, anchorDate, fileName }) {
  const items = (units || []).filter((u) => u.override && u.override.confirmedAddressed === true).map((u) => {
    const c = commitments && commitments.get ? commitments.get(u.id) : null;
    const it = { id: u.id, by: c ? c.by : null, at: c ? c.at : null, targetShop: u.targetShop || null, action: u.action || null, note: (u.override && u.override.plannerNote) || '' };
    if (u.train) it.train = u.train;
    if (u.canonPresent) it.where = u.canonPresent;   // where it was when committed
    if (u.notification) it.defect = String(u.notification).slice(0, DEFECT_MAX);
    return it;
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
  return items.length ? { fromDate: anchorDate, fromFile: fileName, items } : null;
}

/** Score a snapshot against the next report's planned units. -> the check record kept in `checks`. */
export function scoreCommitments(snap, { units, shopConfigs, anchorDate, fileName, by, at }) {
  const byId = new Map((units || []).map((u) => [u.id, u]));
  const results = snap.items.map((it) => {
    const u = byId.get(it.id);
    const outcome = !u ? 'CLOSED' : (it.targetShop && isPhysicallyAtShop(u, it.targetShop, shopConfigs) ? 'AT_SHOP' : (trainNotArrived(u, it) ? 'IN_TRANSIT' : 'MISSED'));
    const r = { id: it.id, by: it.by, at: it.at, targetShop: it.targetShop, action: it.action, outcome };
    if (u) { r.location = u.canonPresent || null; r.train = u.train || null; r.hours = u.trailOnlyHours; }
    if (it.note) r.note = it.note;
    if (it.train) r.commitTrain = it.train;   // the train it was on when committed
    if (it.where) r.commitWhere = it.where;
    if (it.defect) r.defect = it.defect;
    return r;
  });
  const rec = { fromDate: snap.fromDate, toDate: anchorDate, fromFile: snap.fromFile, toFile: fileName, by: by || 'unknown', at, results };
  if (snap.locked) rec.locked = true;
  return rec;
}

/**
 * A late train: the unit is still on a train that is taking it to the committed shop (or its metro hub),
 * or still on the train it was on when committed. That is the railway's delay, not a missed commitment.
 */
export function trainNotArrived(u, it) {
  if (!u || !u.train || !it) return false;
  const shop = it.targetShop;
  if (shop && (u.destDirectShop === shop || (u.destMetroHub && u.destMetroHub.baseShop === shop))) return true;
  return Boolean(it.train && it.train === u.train);
}

/** Counts per outcome. Units on a train that has not arrived are left out of the rates. */
export function countOutcomes(results) {
  const c = { total: 0, CLOSED: 0, AT_SHOP: 0, IN_TRANSIT: 0, MISSED: 0 };
  for (const r of results || []) { c.total++; c[r.outcome] = (c[r.outcome] || 0) + 1; }
  c.counted = c.total - c.IN_TRANSIT;
  c.closeRate = c.counted ? Math.round((c.CLOSED / c.counted) * 100) : 0;
  c.compliance = c.counted ? Math.round(((c.CLOSED + c.AT_SHOP) / c.counted) * 100) : 100;
  return c;
}

/** Check records newest first. */
export const sortedChecks = (checks) => Object.values(checks || {}).filter(Boolean).sort((a, b) => String(b.toDate).localeCompare(String(a.toDate)));

/** Add a check (keyed by its report date) and keep the newest CHECKS_KEEP. Returns a new map. */
export function addCheck(checks, rec, keep = CHECKS_KEEP) {
  const out = Object.assign({}, checks || {}, { [rec.toDate]: rec });
  const keys = Object.keys(out).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - keep))) delete out[k];
  return out;
}

/** How many checks in a row, newest first, scored this unit MISSED (0 when the latest one did not). */
export function missStreak(checks, id) {
  let n = 0;
  for (const c of sortedChecks(checks)) {
    const r = c.results.find((x) => x.id === id);
    if (!r) { if (n) break; continue; }
    if (r.outcome === 'IN_TRANSIT') continue;   // a late train neither counts nor breaks the run
    if (r.outcome !== 'MISSED') break;
    n++;
  }
  return n;
}

/** Per planner over the given checks: [{ by, total, CLOSED, AT_SHOP, MISSED, closeRate }], most commitments first. */
export function trackRecord(list) {
  const per = new Map();
  for (const c of list || []) for (const r of c.results) {
    const k = r.by || 'Not recorded';
    if (!per.has(k)) per.set(k, []);
    per.get(k).push(r);
  }
  return [...per.entries()].map(([by, rs]) => Object.assign({ by }, countOutcomes(rs)))
    .sort((a, b) => (b.total - a.total) || a.by.localeCompare(b.by));
}

/**
 * Per committed shop over the given results: [{ shop, total, CLOSED, AT_SHOP, MISSED, IN_TRANSIT, closeRate }],
 * most notes closed first (the Audit tab's "Closed by shop" summary).
 */
export function shopRecord(results) {
  const per = new Map();
  for (const r of results || []) {
    const k = r.targetShop || 'No shop';
    if (!per.has(k)) per.set(k, []);
    per.get(k).push(r);
  }
  return [...per.entries()].map(([shop, rs]) => Object.assign({ shop }, countOutcomes(rs)))
    .sort((a, b) => (b.CLOSED - a.CLOSED) || (b.total - a.total) || a.shop.localeCompare(b.shop));
}

/**
 * The next-day check that scores File A's commitments against File B: same report files, else the check
 * that ends on File B's report. -> the check record or null.
 */
export function checkForCompare(checks, fileA, fileB) {
  const list = sortedChecks(checks);
  return list.find((c) => c.fromFile === fileA && c.toFile === fileB) || list.find((c) => c.toFile === fileB) || null;
}

/** shopRecord rows in a fixed shop order (e.g. the call regions), shops not in it last. */
export function shopRecordInOrder(results, order) {
  const rank = (s) => { const i = order.indexOf(s); return i < 0 ? order.length : i; };
  return shopRecord(results).sort((a, b) => rank(a.shop) - rank(b.shop) || a.shop.localeCompare(b.shop));
}

/** Why a `checks` op value is malformed, or ''. */
export function checkError(key, v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return 'checks key must be the report date (YYYY-MM-DD).';
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'A check must be an object.';
  if (v.toDate !== key || typeof v.fromDate !== 'string') return 'A check needs fromDate and toDate (its key).';
  if (!Array.isArray(v.results) || v.results.length > MAX_RESULTS) return `A check needs a results list (${MAX_RESULTS} at most).`;
  if (!v.results.every((r) => r && typeof r.id === 'string' && CHECK_OUTCOMES.includes(r.outcome))) return 'Each check result needs a unit id and an outcome.';
  return '';
}

const shortDate = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return isNaN(d) ? String(iso) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
};

/** Accountability log entries for a new check: one summary line, then one per unit. */
export function describeCheck(v) {
  const c = countOutcomes(v.results), from = shortDate(v.fromDate), to = shortDate(v.toDate);
  const late = c.IN_TRANSIT ? `, ${c.IN_TRANSIT} on a train not arrived yet (not counted)` : '';
  const out = [{ unit: null, kind: 'CHECK', text: `Next-day check of ${from} ${v.locked ? 'locked ' : ''}commitments against the ${to} report: ${c.CLOSED} closed, ${c.AT_SHOP} at shop, ${c.MISSED} missed${late} (${c.closeRate}% closed)` }];
  for (const r of v.results) {
    const who = r.by ? ` (committed by ${r.by})` : '';
    const what = r.outcome === 'CLOSED' ? 'closed, no longer on the report'
      : r.outcome === 'AT_SHOP' ? `at ${r.targetShop}, not closed yet`
        : r.outcome === 'IN_TRANSIT' ? `still on ${r.train || 'its train'}, not arrived yet (late train, not counted as missed)`
        : `missed, still on the report at ${formatStationDisplay(r.location)}${r.targetShop ? `, not at ${r.targetShop}` : ''}`;
    out.push({ unit: r.id, kind: `CHECK_${r.outcome}`, text: `${from} commitment${who} on the ${to} report: ${what}` });
  }
  return out;
}

const DEFECT_MAX = 300;

/** CSV of one or more checks (newest first). */
export function buildCommitCheckCsvString(list, stamp) {
  const lines = ['CHECK_DATE,COMMITTED_ON,UNIT_ID,COMMITTED_BY,COMMITTED_AT,TARGET_SHOP,PLAN_ACTION,OUTCOME,TRAIN_WHEN_COMMITTED,LOCATION_WHEN_COMMITTED,LOCATION_ON_CHECK,TRAIN_ON_CHECK,TRAIL_ONLY_HOURS,DEFECT_NOTIFICATION,PLANNER_NOTE'];
  for (const c of list) for (const r of c.results) {
    lines.push([c.toDate, c.fromDate, r.id, r.by || '', r.at || '', r.targetShop || '', r.action ? humanActionLabel(r.action) : '', CHECK_LABELS[r.outcome], r.commitTrain || '', r.commitWhere ? formatStationDisplay(r.commitWhere) : '', r.location ? formatStationDisplay(r.location) : (r.outcome === 'CLOSED' ? 'Off the report' : ''), r.train || '', r.hours ?? '', r.defect || '', r.note || ''].map(csvEscape).join(','));
  }
  const all = countOutcomes(list.flatMap((c) => c.results));
  lines.push(csvEscape(`# Next-Day Commitment Check | ${list.length} check(s) | ${all.total} commitment(s): ${all.CLOSED} closed, ${all.AT_SHOP} at shop, ${all.MISSED} missed, ${all.IN_TRANSIT} train not arrived (${all.closeRate}% closed) | ${stamp}`));
  return lines.join('\n');
}
