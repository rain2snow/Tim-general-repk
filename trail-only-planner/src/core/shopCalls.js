/**
 * Shop calls (rebuild addition): the orchestrator goes through the shops one by one with motive power and
 * each shop, covering what is at the shop, what is inbound by train and what sits nearby for a shop truck.
 * Once every shop is covered, the commitments are locked in and sent as one summary email; the next day's
 * check (core/commitCheck.js) scores the locked list.
 *
 * Shared collection `calls`, keyed by report date (YYYY-MM-DD):
 *   { date, shops: { SYM: { by, at }, CHI: { by, at }, ... }, lock?: { by, at, fileName, items: [...] } }
 * Shop keys are LRC tab keys, so WCT + KIR are one call (CHI). Pure: browser, Node and the Pages Function.
 */
import { SHOP_CODES, LRC_GROUPS, DAY_SHORT_LABELS } from './constants.js';
import { isPhysicallyAtShop, TriageAllocator } from './allocate.js';
import { snapshotCommitments } from './commitCheck.js';
import { SHOP_GEO, STATION_GEO } from './stationGeo.js';
import { haversineKm } from './nearestShop.js';
import { escapeHtml, csvEscape, humanActionLabel, humanCategoryLabel, formatStationDisplay, formatEmailEtaText } from './format.js';

export const CALLS_KEEP = 30;
const MAX_ITEMS = 2000;

/** Call keys in call order: each shop, with an LRC group (WCT + KIR) as one call where its first shop is. */
export function callKeys() {
  const out = [];
  for (const c of SHOP_CODES) {
    const g = Object.keys(LRC_GROUPS).find((k) => LRC_GROUPS[k].shops.includes(c));
    const k = g || c;
    if (!out.includes(k)) out.push(k);
  }
  return out;
}
export const callShops = (key) => (LRC_GROUPS[key] ? LRC_GROUPS[key].shops.slice() : [key]);
export const callLabel = (key, shopConfigs) => (LRC_GROUPS[key] ? `${LRC_GROUPS[key].label} — ${LRC_GROUPS[key].name}` : `${key} — ${shopConfigs && shopConfigs[key] ? shopConfigs[key].name : key}`);

const INBOUND_TIERS = new Set(['T3A_INBOUND_SHOP_MATCHED', 'T3B_INBOUND_SHOP_MISMATCH', 'T3C_INBOUND_SHOP_UNTAGGED', 'T4A_INBOUND_METRO_TAGGED', 'T4B_INBOUND_METRO_UNTAGGED']);

/** Straight-line km from a unit's shop-truck station (or where it is / is going) to a shop, or null. */
export function kmToShop(u, shop) {
  const st = u.shopTruckStation || (u.train ? u.canonDest : u.canonPresent) || u.canonPresent;
  const a = st && STATION_GEO[st], b = SHOP_GEO[shop];
  if (a && b) return Math.round(haversineKm(a, b));
  return u.shopBasis && u.shopBasis.shop === shop ? u.shopBasis.km : null;
}

/**
 * What one call covers: -> { key, shops, atShop, inbound, vicinity, committed, total }
 *   atShop    units for these shops sitting at the shop (or its metro yard) now
 *   inbound   units on a train to the shop (or its metro hub)
 *   vicinity  line point units (in a yard or on a train to a non-shop station) closest to / tagged for
 *             these shops: shop truck candidates, nearest first
 */
export function buildCall(key, { units, shopConfigs, winterPriorityActive }) {
  const shops = callShops(key), set = new Set(shops), cmp = TriageAllocator.makeComparator(winterPriorityActive);
  const mine = (units || []).filter((u) => u.targetShop && set.has(u.targetShop));
  const atShop = [], inbound = [], vicinity = [];
  for (const u of mine) {
    if (isPhysicallyAtShop(u, u.targetShop, shopConfigs) || u.tier === 'T1_AT_SHOP_STATIONARY' || u.tier === 'T2_AT_SHOP_OUTBOUND' || u.tier === 'T4C_AT_METRO_STATIONARY') atShop.push(u);
    else if (INBOUND_TIERS.has(u.tier)) inbound.push(u);
    else vicinity.push(Object.assign(u, { callKm: kmToShop(u, u.targetShop) }));
  }
  atShop.sort(cmp);
  inbound.sort((a, b) => ((a.etaOffsetDays ?? 99) - (b.etaOffsetDays ?? 99)) || cmp(a, b));
  vicinity.sort((a, b) => ((b.shopTruckEligible ? 1 : 0) - (a.shopTruckEligible ? 1 : 0)) || ((a.callKm ?? 1e9) - (b.callKm ?? 1e9)) || cmp(a, b));
  const committed = mine.filter((u) => u.override && u.override.confirmedAddressed).length;
  return { key, shops, atShop, inbound, vicinity, committed, total: mine.length };
}

/** Lock in the commitments in force: -> the `lock` part of a calls record, or null when there are none. */
export function lockCommitments({ units, commitments, anchorDate, fileName, by, at }) {
  const snap = snapshotCommitments({ units, commitments, anchorDate, fileName });
  return snap ? { by: by || 'unknown', at, fileName, items: snap.items } : null;
}

/** Commitments changed since the lock: -> { added: [ids], removed: [ids] } */
export function lockDrift(lock, units) {
  const now = new Set((units || []).filter((u) => u.override && u.override.confirmedAddressed).map((u) => u.id));
  const was = new Set(lock && lock.items ? lock.items.map((i) => i.id) : []);
  return { added: [...now].filter((id) => !was.has(id)).sort(), removed: [...was].filter((id) => !now.has(id)).sort() };
}

/** A calls record with one shop marked as covered (or un-marked). Returns a new record. */
export function markCall(rec, date, key, { by, at, done = true }) {
  const out = JSON.parse(JSON.stringify(rec || { date, shops: {} }));
  out.date = date; out.shops = out.shops || {};
  if (done) out.shops[key] = { by: by || 'unknown', at }; else delete out.shops[key];
  return out;
}

/** Keep the newest CALLS_KEEP records. Returns a new map. */
export function trimCalls(calls, keep = CALLS_KEEP) {
  const out = Object.assign({}, calls || {});
  const keys = Object.keys(out).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - keep))) delete out[k];
  return out;
}

/** Why a `calls` op value is malformed, or ''. */
export function callsError(key, v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return 'calls key must be the report date (YYYY-MM-DD).';
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'A calls record must be an object.';
  if (v.date !== key || !v.shops || typeof v.shops !== 'object' || Array.isArray(v.shops)) return 'A calls record needs date (its key) and shops.';
  if (v.lock !== undefined) {
    const l = v.lock;
    if (!l || typeof l !== 'object' || !Array.isArray(l.items) || l.items.length > MAX_ITEMS) return `A lock needs an items list (${MAX_ITEMS} at most).`;
    if (!l.items.every((i) => i && typeof i.id === 'string')) return 'Each locked commitment needs a unit id.';
  }
  return '';
}

const shortDate = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return isNaN(d) ? String(iso) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
};

/** Accountability log entries for a calls record going from `a` to `b`. */
export function describeCalls(key, a, b) {
  const x = a || { shops: {} }, y = b || { shops: {} }, out = [], d = shortDate(key);
  for (const k of new Set([...Object.keys(x.shops || {}), ...Object.keys(y.shops || {})])) {
    const was = Boolean(x.shops && x.shops[k]), is = Boolean(y.shops && y.shops[k]);
    if (was !== is) out.push({ unit: null, kind: is ? 'CALL' : 'CALL_UNDO', text: is ? `Shop call with ${k} done (${d} report)` : `Reopened the ${k} shop call (${d} report)` });
  }
  const la = x.lock, lb = y.lock;
  if (lb && (!la || la.at !== lb.at)) out.push({ unit: null, kind: 'LOCK', text: `${la ? 'Re-locked' : 'Locked in'} ${lb.items.length} commitment(s) for the ${d} report and sent the summary` });
  else if (la && !lb) out.push({ unit: null, kind: 'LOCK', text: `Unlocked the ${d} commitments` });
  return out;
}

const TH = 'padding:6px 8px;border:1px solid #DADCE0;background-color:#F1F3F4;text-align:left;font-size:11.5px;';
const TD = 'padding:6px 8px;border:1px solid #DADCE0;vertical-align:top;font-size:12px;';

/** Where a unit is, for the summary: at a station, or on a train to a station with its ETA. */
const whereText = (u) => (!u ? 'Off the report' : (u.train ? `${u.train} → ${formatStationDisplay(u.canonDest)} · ${formatEmailEtaText(u)}` : `At ${formatStationDisplay(u.canonPresent)} (${u.hoursAtPresent}h)`));

/** The commitment summary email (Outlook-safe HTML): one block per call with each locked unit. */
export function buildCommitmentEmailHtml(lock, { units, shopConfigs, anchorDate, calls }) {
  const byId = new Map((units || []).map((u) => [u.id, u]));
  const items = (lock && lock.items) || [];
  const head = `<table style="width:100%;border-collapse:collapse;"><tr><td style="background-color:#202124;color:#FFFFFF;padding:10px 12px;font-weight:bold;font-size:14px;">Trail-Only Shop Commitments — ${escapeHtml(shortDate(anchorDate))} report | ${items.length} locomotive(s)</td></tr><tr><td style="background-color:#EEEEEE;padding:6px 12px;border:1px solid #DADCE0;border-top:none;font-size:11.5px;">Locked in by <strong>${escapeHtml(lock ? lock.by : '—')}</strong>${lock && lock.at ? ' at ' + escapeHtml(new Date(lock.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })) : ''} after the shop calls. Tomorrow's report is checked against this list: closed, at the shop, or missed. Units still on a train that has not arrived are not counted as missed.</td></tr></table>`;
  let body = '';
  for (const key of callKeys()) {
    const shops = new Set(callShops(key));
    const rows = items.filter((i) => i.targetShop && shops.has(i.targetShop));
    const covered = calls && calls.shops && calls.shops[key];
    if (!rows.length) { body += `<p style="margin:14px 0 4px;font-size:12.5px;"><strong>${escapeHtml(callLabel(key, shopConfigs))}</strong> — no commitments${covered ? '' : ' (call not marked done)'}.</p>`; continue; }
    const mb = callShops(key).map((c) => shopConfigs[c].lrcMailbox).join('; ');
    body += `<h4 style="margin:16px 0 6px;font-size:13px;color:#202124;">${escapeHtml(callLabel(key, shopConfigs))} (${rows.length}) <span style="font-weight:normal;color:#52565B;font-size:11.5px;">To: ${escapeHtml(mb)}</span></h4><table style="width:100%;border-collapse:collapse;"><tr><th style="${TH}">Unit</th><th style="${TH}">Where now</th><th style="${TH}">Plan</th><th style="${TH}">Work</th><th style="${TH}">Note</th><th style="${TH}">Committed by</th></tr>`;
    for (const it of rows) {
      const u = byId.get(it.id);
      body += `<tr><td style="${TD}font-family:Consolas,monospace;"><strong>${escapeHtml(it.id)}</strong>${it.targetShop !== key ? ` (${escapeHtml(it.targetShop)})` : ''}</td><td style="${TD}">${escapeHtml(whereText(u))}</td><td style="${TD}">${escapeHtml(it.action ? humanActionLabel(it.action) : '—')}${u && u.dayBucket ? ' · ' + escapeHtml(DAY_SHORT_LABELS[u.dayBucket] || '') : ''}</td><td style="${TD}">${escapeHtml(u ? humanCategoryLabel(u.repairCategory) : '—')}${u && u.isFraOverdue ? ' <strong style="color:#B91C1C;">FRA OVERDUE</strong>' : ''}</td><td style="${TD}">${escapeHtml(it.note || '')}</td><td style="${TD}">${escapeHtml(it.by || 'Not recorded')}</td></tr>`;
    }
    body += '</table>';
  }
  const other = items.filter((i) => !i.targetShop);
  const mp = other.filter((i) => i.action === 'REFER_TO_MOTIVE_POWER'), none = other.filter((i) => i.action !== 'REFER_TO_MOTIVE_POWER');
  if (mp.length) body += `<h4 style="margin:16px 0 6px;font-size:13px;">Motive Power (${mp.length}) <span style="font-weight:normal;color:#52565B;font-size:11.5px;">To: NOC-MP-DESK</span></h4><table style="width:100%;border-collapse:collapse;"><tr><th style="${TH}">Unit</th><th style="${TH}">Where now</th><th style="${TH}">Work</th><th style="${TH}">Note</th><th style="${TH}">Committed by</th></tr>${mp.map((it) => { const u = byId.get(it.id); return `<tr><td style="${TD}font-family:Consolas,monospace;"><strong>${escapeHtml(it.id)}</strong></td><td style="${TD}">${escapeHtml(whereText(u))}</td><td style="${TD}">${escapeHtml(u ? humanCategoryLabel(u.repairCategory) : '—')}</td><td style="${TD}">${escapeHtml(it.note || '')}</td><td style="${TD}">${escapeHtml(it.by || 'Not recorded')}</td></tr>`; }).join('')}</table>`;
  if (none.length) body += `<h4 style="margin:16px 0 6px;font-size:13px;">Not assigned to a shop (${none.length})</h4><p style="font-size:12px;">${none.map((i) => escapeHtml(i.id)).join(', ')}</p>`;
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:12px;color:#202124;">${head}${body}</div>`;
}

/** Mailboxes of every shop with a locked commitment. */
export function lockMailboxes(lock, shopConfigs) {
  const set = new Set((lock && lock.items ? lock.items : []).map((i) => i.targetShop).filter(Boolean));
  const mbs = SHOP_CODES.filter((c) => set.has(c)).map((c) => shopConfigs[c].lrcMailbox);
  if ((lock && lock.items ? lock.items : []).some((i) => i.action === 'REFER_TO_MOTIVE_POWER')) mbs.push('NOC-MP-DESK');
  return mbs.join('; ');
}

/** CSV of a lock. */
export function buildLockCsvString(lock, { units, anchorDate }) {
  const byId = new Map((units || []).map((u) => [u.id, u]));
  const lines = ['REPORT_DATE,UNIT_ID,TARGET_SHOP,PLAN_ACTION,WHERE_NOW,WORK_TYPE,FRA_OVERDUE,COMMITTED_BY,COMMITTED_AT,PLANNER_NOTE'];
  for (const it of (lock && lock.items) || []) {
    const u = byId.get(it.id);
    lines.push([anchorDate, it.id, it.targetShop || '', it.action ? humanActionLabel(it.action) : '', whereText(u), u ? humanCategoryLabel(u.repairCategory) : '', u ? Boolean(u.isFraOverdue) : '', it.by || '', it.at || '', it.note || ''].map(csvEscape).join(','));
  }
  lines.push(csvEscape(`# Locked commitments | ${anchorDate} | ${(lock && lock.items ? lock.items.length : 0)} unit(s) | locked by ${lock ? lock.by : ''} at ${lock ? lock.at : ''}`));
  return lines.join('\n');
}
