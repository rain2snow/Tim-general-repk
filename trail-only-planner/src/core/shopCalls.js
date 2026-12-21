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
import { SHOP_CODES, LRC_GROUPS, DAY_SHORT_LABELS, CALL_REGIONS } from './constants.js';
import { isPhysicallyAtShop, TriageAllocator } from './allocate.js';
import { snapshotCommitments } from './commitCheck.js';
import { SHOP_GEO, STATION_GEO } from './stationGeo.js';
import { haversineKm } from './nearestShop.js';
import { escapeHtml, csvEscape, humanActionLabel, humanCategoryLabel, formatStationDisplay, formatEmailEtaText } from './format.js';

export const CALLS_KEEP = 30;
const MAX_ITEMS = 2000;

/**
 * Call keys in call order: region by region (CALL_REGIONS: South, West, East), shops in their region's order,
 * with an LRC group (WCT + KIR) as one call where its first shop is.
 */
export function callKeys() {
  const out = [];
  for (const c of CALL_REGIONS.flatMap((r) => r.shops).concat(SHOP_CODES)) {
    if (!SHOP_CODES.includes(c)) continue;
    const g = Object.keys(LRC_GROUPS).find((k) => LRC_GROUPS[k].shops.includes(c));
    const k = g || c;
    if (!out.includes(k)) out.push(k);
  }
  return out;
}
/** Region of a call key ('CHI' -> South), or null. */
export const callRegion = (key) => CALL_REGIONS.find((r) => r.shops.includes(callShops(key)[0])) || null;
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
  // by arrival: units sitting in a yard are there now (0), then trains by ETA, a train with no ETA last; then shop-truck work, then nearest
  vicinity.sort((a, b) => (arrivalRank(a) - arrivalRank(b)) || ((b.shopTruckEligible ? 1 : 0) - (a.shopTruckEligible ? 1 : 0)) || ((a.callKm ?? 1e9) - (b.callKm ?? 1e9)) || cmp(a, b));
  const committed = mine.filter((u) => u.override && u.override.confirmedAddressed).length;
  return { key, shops, atShop, inbound, vicinity, committed, total: mine.length };
}

/** Sort key for arrival at the line point: in a yard now = 0 (and before today's trains), else the ETA day offset; no ETA last. */
export function arrivalRank(u) {
  if (!u.train) return -0.5;
  const o = u.etaOffsetDays;
  return o === null || o === undefined ? 1e6 : o;
}

/** Lock in the commitments in force: -> the `lock` part of a calls record, or null when there are none. */
export function lockCommitments({ units, commitments, anchorDate, fileName, by, at }) {
  const snap = snapshotCommitments({ units, commitments, anchorDate, fileName });
  // units handed to Motive Power go in the summary too, committed or not
  const mp = (units || []).filter((u) => u.override && u.override.manualShopOverride === 'MP').map((u) => Object.assign({ id: u.id }, u.override.plannerNote ? { note: u.override.plannerNote } : {})).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!snap && !mp.length) return null;
  return Object.assign({ by: by || 'unknown', at, fileName, items: snap ? snap.items : [] }, mp.length ? { mp } : {});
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
    if (l.mp !== undefined && (!Array.isArray(l.mp) || l.mp.length > MAX_ITEMS || !l.mp.every((i) => i && typeof i.id === 'string'))) return 'Motive Power units need a unit id each.';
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
  if (lb && (!la || la.at !== lb.at)) out.push({ unit: null, kind: 'LOCK', text: `${la ? 'Re-locked' : 'Locked in'} ${lb.items.length} commitment(s)${lb.mp && lb.mp.length ? ` and ${lb.mp.length} Motive Power unit(s)` : ''} for the ${d} report and sent the summary` });
  else if (la && !lb) out.push({ unit: null, kind: 'LOCK', text: `Unlocked the ${d} commitments` });
  return out;
}

const TH = 'padding:6px 8px;border:1px solid #DADCE0;background-color:#F1F3F4;text-align:left;font-size:11.5px;';
const TD = 'padding:6px 8px;border:1px solid #DADCE0;vertical-align:top;font-size:12px;';

/** Where a unit is, for the summary: at a station, or on a train to a station with its ETA. */
const whereText = (u) => (!u ? 'Off the report' : (u.train ? `${u.train} → ${formatStationDisplay(u.canonDest)} · ${formatEmailEtaText(u)}` : `At ${formatStationDisplay(u.canonPresent)} (${u.hoursAtPresent}h)`));

/** Units in the lock summary: committed shop units, and Motive Power units (handed to MP, committed or not). */
function lockParts(lock, byId) {
  const items = (lock && lock.items) || [];
  const mpIds = new Set([...((lock && lock.mp) || []).map((i) => i.id), ...items.filter((i) => i.action === 'REFER_TO_MOTIVE_POWER').map((i) => i.id)]);
  const mp = [...mpIds].sort().map((id) => Object.assign({ id }, items.find((i) => i.id === id) || {}, ((lock && lock.mp) || []).find((i) => i.id === id) || {}));
  const shop = items.filter((i) => i.targetShop);
  const none = items.filter((i) => !i.targetShop && !mpIds.has(i.id));
  return { shop, mp, none, byId };
}
const dayOf = (u) => (!u ? 'OFF' : (u.dayBucket === 'DAY_0' ? 'TODAY' : (u.dayBucket === 'DAY_1' ? 'TOMORROW' : 'LATER')));
const countDays = (list, byId) => { const c = { TODAY: 0, TOMORROW: 0, LATER: 0, OFF: 0 }; for (const i of list) c[dayOf(byId.get(i.id))]++; return c; };

/** Planned today / tomorrow / later, Motive Power and total for a lock. */
export function lockSummary(lock, units) {
  const byId = new Map((units || []).map((u) => [u.id, u]));
  const p = lockParts(lock, byId), d = countDays(p.shop, byId);
  return { today: d.TODAY, tomorrow: d.TOMORROW, later: d.LATER + d.OFF, mp: p.mp.length, notAssigned: p.none.length, shopUnits: p.shop.length, total: p.shop.length + p.mp.length + p.none.length };
}

const BOX = 'padding:8px 10px;border:1px solid #DADCE0;text-align:center;';
const boxCell = (label, n, color) => `<td style="${BOX}"><div style="font-size:11px;color:#52565B;text-transform:uppercase;letter-spacing:.03em;">${label}</div><div style="font-size:20px;font-weight:bold;color:${color};">${n}</div></td>`;

/** The commitment summary email (Outlook-safe HTML): totals for today / tomorrow, one block per call, then Motive Power. */
export function buildCommitmentEmailHtml(lock, { units, shopConfigs, anchorDate, calls }) {
  const byId = new Map((units || []).map((u) => [u.id, u]));
  const p = lockParts(lock, byId), sum = lockSummary(lock, units);
  const head = `<table style="width:100%;border-collapse:collapse;"><tr><td style="background-color:#202124;color:#FFFFFF;padding:10px 12px;font-weight:bold;font-size:14px;">Trail-Only Shop Commitments — ${escapeHtml(shortDate(anchorDate))} report | ${sum.total} locomotive(s)</td></tr></table>`
    + `<table style="width:100%;border-collapse:collapse;margin-top:6px;"><tr>${boxCell('Planned today', sum.today, '#166534')}${boxCell('Planned tomorrow', sum.tomorrow, '#1E40AF')}${boxCell('Day +2 and later', sum.later, '#202124')}${boxCell('Motive Power', sum.mp, '#1E40AF')}${boxCell('Total', sum.total, '#202124')}</tr></table>`;
  const dayText = (u) => (u && u.dayBucket ? DAY_SHORT_LABELS[u.dayBucket] || '' : '');
  let body = '';
  for (const key of callKeys()) {
    const shops = new Set(callShops(key));
    const rows = p.shop.filter((i) => shops.has(i.targetShop));
    const covered = calls && calls.shops && calls.shops[key];
    if (!rows.length) { body += `<p style="margin:14px 0 4px;font-size:12.5px;"><strong>${escapeHtml(callLabel(key, shopConfigs))}</strong> — no commitments${covered ? '' : ' (call not marked done)'}.</p>`; continue; }
    const mb = callShops(key).map((c) => shopConfigs[c].lrcMailbox).join('; '), d = countDays(rows, byId);
    body += `<h4 style="margin:16px 0 6px;font-size:13px;color:#202124;">${escapeHtml(callLabel(key, shopConfigs))} (${rows.length}: ${d.TODAY} today, ${d.TOMORROW} tomorrow${d.LATER + d.OFF ? `, ${d.LATER + d.OFF} later` : ''}) <span style="font-weight:normal;color:#52565B;font-size:11.5px;">To: ${escapeHtml(mb)}</span></h4><table style="width:100%;border-collapse:collapse;"><tr><th style="${TH}">Unit</th><th style="${TH}">Where now</th><th style="${TH}">Plan</th><th style="${TH}">Work</th><th style="${TH}">Note</th><th style="${TH}">Committed by</th></tr>`;
    for (const it of rows) {
      const u = byId.get(it.id);
      body += `<tr><td style="${TD}font-family:Consolas,monospace;"><strong>${escapeHtml(it.id)}</strong>${it.targetShop !== key ? ` (${escapeHtml(it.targetShop)})` : ''}</td><td style="${TD}">${escapeHtml(whereText(u))}</td><td style="${TD}">${escapeHtml(it.action ? humanActionLabel(it.action) : '—')}${dayText(u) ? ' · ' + escapeHtml(dayText(u)) : ''}</td><td style="${TD}">${escapeHtml(u ? humanCategoryLabel(u.repairCategory) : '—')}${u && u.isFraOverdue ? ' <strong style="color:#B91C1C;">FRA OVERDUE</strong>' : ''}</td><td style="${TD}">${escapeHtml(it.note || '')}</td><td style="${TD}">${escapeHtml(it.by || 'Not recorded')}</td></tr>`;
    }
    body += '</table>';
  }
  body += `<h4 style="margin:16px 0 6px;font-size:13px;color:#1E40AF;">Motive Power (${p.mp.length}) <span style="font-weight:normal;color:#52565B;font-size:11.5px;">To: NOC-MP-DESK</span></h4>`;
  body += p.mp.length ? `<table style="width:100%;border-collapse:collapse;"><tr><th style="${TH}">Unit</th><th style="${TH}">Where now</th><th style="${TH}">Work</th><th style="${TH}">Note</th></tr>${p.mp.map((it) => { const u = byId.get(it.id); return `<tr><td style="${TD}font-family:Consolas,monospace;"><strong>${escapeHtml(it.id)}</strong></td><td style="${TD}">${escapeHtml(whereText(u))}</td><td style="${TD}">${escapeHtml(u ? humanCategoryLabel(u.repairCategory) : '—')}${u && u.isFraOverdue ? ' <strong style="color:#B91C1C;">FRA OVERDUE</strong>' : ''}</td><td style="${TD}">${escapeHtml(it.note || '')}</td></tr>`; }).join('')}</table>` : '<p style="font-size:12px;margin:0;">No units handed to Motive Power.</p>';
  if (p.none.length) body += `<h4 style="margin:16px 0 6px;font-size:13px;">Not assigned to a shop (${p.none.length})</h4><p style="font-size:12px;">${p.none.map((i) => escapeHtml(i.id)).join(', ')}</p>`;
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:12px;color:#202124;">${head}${body}</div>`;
}

/** Mailboxes of every shop with a locked commitment, plus the NOC / MP desk when Motive Power has units. */
export function lockMailboxes(lock, shopConfigs) {
  const items = (lock && lock.items) || [];
  const set = new Set(items.map((i) => i.targetShop).filter(Boolean));
  const mbs = SHOP_CODES.filter((c) => set.has(c)).map((c) => shopConfigs[c].lrcMailbox);
  if ((lock && lock.mp && lock.mp.length) || items.some((i) => i.action === 'REFER_TO_MOTIVE_POWER')) mbs.push('NOC-MP-DESK');
  return mbs.join('; ');
}

/** The summary as an email file (.eml): opens in Outlook as a new message ready to send. */
export function buildCommitmentEml(lock, ctx) {
  const html = buildCommitmentEmailHtml(lock, ctx), sum = lockSummary(lock, ctx.units);
  const subject = `Trail-Only Shop Commitments - ${shortDate(ctx.anchorDate)} report (${sum.today} today, ${sum.tomorrow} tomorrow${sum.mp ? `, ${sum.mp} MP` : ''})`;
  const b64 = typeof Buffer !== 'undefined' ? Buffer.from(html, 'utf8').toString('base64') : btoa(unescape(encodeURIComponent(html)));
  return [`To: ${lockMailboxes(lock, ctx.shopConfigs)}`, `Subject: ${subject}`, 'X-Unsent: 1', 'MIME-Version: 1.0', 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64.replace(/.{76}/g, '$&\r\n')].join('\r\n');
}

/** CSV of a lock. */
export function buildLockCsvString(lock, { units, anchorDate }) {
  const byId = new Map((units || []).map((u) => [u.id, u]));
  const lines = ['REPORT_DATE,UNIT_ID,TARGET_SHOP,PLAN_ACTION,WHERE_NOW,WORK_TYPE,FRA_OVERDUE,COMMITTED_BY,COMMITTED_AT,PLANNER_NOTE'];
  for (const it of (lock && lock.items) || []) {
    const u = byId.get(it.id);
    lines.push([anchorDate, it.id, it.targetShop || '', it.action ? humanActionLabel(it.action) : '', whereText(u), u ? humanCategoryLabel(u.repairCategory) : '', u ? Boolean(u.isFraOverdue) : '', it.by || '', it.at || '', it.note || ''].map(csvEscape).join(','));
  }
  const inItems = new Set(((lock && lock.items) || []).map((i) => i.id));
  for (const it of (lock && lock.mp) || []) {
    if (inItems.has(it.id)) continue;
    const u = byId.get(it.id);
    lines.push([anchorDate, it.id, 'MP', humanActionLabel('REFER_TO_MOTIVE_POWER'), whereText(u), u ? humanCategoryLabel(u.repairCategory) : '', u ? Boolean(u.isFraOverdue) : '', '', '', it.note || ''].map(csvEscape).join(','));
  }
  lines.push(csvEscape(`# Locked commitments | ${anchorDate} | ${lockSummary(lock, units).total} unit(s) | locked by ${lock ? lock.by : ''} at ${lock ? lock.at : ''}`));
  return lines.join('\n');
}

/* ------------------------------------------------------------------ pre-call pack: every shop's breakdown */

const BD_SECTIONS = [['atShop', 'At the shop now'], ['inbound', 'Inbound by train'], ['vicinity', 'In the vicinity: shop truck candidates']];
const arrivalText = (u) => (u.train ? formatEmailEtaText(u) : `In yard now (${u.hoursAtPresent}h)`);

/** Every shop's breakdown (at shop / inbound / shop truck candidates) as Outlook-safe HTML, so shops can prepare for the call. */
export function buildBreakdownHtml({ units, shopConfigs, winterPriorityActive, anchorDate }) {
  const ctx = { units, shopConfigs, winterPriorityActive };
  const calls = callKeys().map((k) => ({ k, c: buildCall(k, ctx) }));
  const total = calls.reduce((n, x) => n + x.c.total, 0);
  let html = `<table style="width:100%;border-collapse:collapse;"><tr><td style="background-color:#202124;color:#FFFFFF;padding:10px 12px;font-weight:bold;font-size:14px;">Trail-Only Shop Breakdown — ${escapeHtml(shortDate(anchorDate))} report | ${callKeys().length} shops | ${total} locomotive(s) | for the shop call</td></tr></table>`;
  for (const { k, c } of calls) {
    const mb = callShops(k).map((s) => shopConfigs[s].lrcMailbox).join('; ');
    html += `<h3 style="margin:18px 0 4px;font-size:14px;color:#202124;">${escapeHtml(callLabel(k, shopConfigs))} <span style="font-weight:normal;color:#52565B;font-size:11.5px;">To: ${escapeHtml(mb)} · at shop ${c.atShop.length} · inbound ${c.inbound.length} · shop truck ${c.vicinity.length}</span></h3>`;
    for (const [key, title] of BD_SECTIONS) {
      const list = c[key];
      if (!list.length) { html += `<p style="margin:6px 0;font-size:12px;"><strong>${title}</strong>: none.</p>`; continue; }
      html += `<h4 style="margin:10px 0 4px;font-size:12.5px;">${title} (${list.length})</h4><table style="width:100%;border-collapse:collapse;"><tr><th style="${TH}">Unit</th><th style="${TH}">Status</th><th style="${TH}">Current location</th><th style="${TH}">Train → destination</th><th style="${TH}">Arrival</th><th style="${TH}">Plan</th><th style="${TH}">Work</th><th style="${TH}">Defect / note</th></tr>`;
      for (const u of list) {
        const ov = u.override || {};
        html += `<tr><td style="${TD}font-family:Consolas,monospace;"><strong>${escapeHtml(u.id)}</strong> ${escapeHtml(u.locoType || '')}${ov.confirmedAddressed ? ' <strong style="color:#166534;">[COMMITTED]</strong>' : ''}</td><td style="${TD}">${escapeHtml(u.status || '')}</td><td style="${TD}">${escapeHtml(formatStationDisplay(u.canonPresent))} (${u.hoursAtPresent}h)${key === 'vicinity' && u.callKm != null ? `<br><span style="color:#52565B;">~${u.callKm} km to ${escapeHtml(u.targetShop)}</span>` : ''}</td><td style="${TD}">${u.train ? `${escapeHtml(u.train)} → ${escapeHtml(formatStationDisplay(u.canonDest))}` : '—'}</td><td style="${TD}">${escapeHtml(arrivalText(u))}</td><td style="${TD}">${escapeHtml(humanActionLabel(u.action))}${u.dayBucket && DAY_SHORT_LABELS[u.dayBucket] ? ' · ' + escapeHtml(DAY_SHORT_LABELS[u.dayBucket]) : ''}${key === 'vicinity' ? (u.shopTruckEligible ? ' · shop truck OK' : ' · needs the shop') : ''}</td><td style="${TD}">${escapeHtml(humanCategoryLabel(u.repairCategory))}${u.isFraOverdue ? ' <strong style="color:#B91C1C;">FRA OVERDUE</strong>' : ''}</td><td style="${TD}">${escapeHtml(u.notification || '')}${ov.plannerNote ? `<br><strong style="color:#1E40AF;">Note: ${escapeHtml(ov.plannerNote)}</strong>` : ''}</td></tr>`;
      }
      html += '</table>';
    }
  }
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:12px;color:#202124;">${html}</div>`;
}

/** Every shop's breakdown as CSV: one row per unit. */
export function buildBreakdownCsvString({ units, shopConfigs, winterPriorityActive, anchorDate }) {
  const ctx = { units, shopConfigs, winterPriorityActive }, lines = ['REPORT_DATE,SHOP_CALL,SECTION,UNIT_ID,LOCO_TYPE,STATUS,CURRENT_LOCATION,HOURS_AT_LOCATION,TRAIN,TRAIN_DESTINATION,ARRIVAL,KM_TO_SHOP,TARGET_SHOP,PLAN_ACTION,DAY,SHOP_TRUCK_OK,WORK_TYPE,FRA_OVERDUE,COMMITTED,DEFECT_NOTIFICATION,PLANNER_NOTE'];
  let n = 0;
  for (const k of callKeys()) {
    const c = buildCall(k, ctx);
    for (const [key, title] of BD_SECTIONS) for (const u of c[key]) {
      n++;
      const ov = u.override || {};
      lines.push([anchorDate, k, title, u.id, u.locoType || '', u.status || '', formatStationDisplay(u.canonPresent), u.hoursAtPresent, u.train || '', u.train ? formatStationDisplay(u.canonDest) : '', arrivalText(u), key === 'vicinity' && u.callKm != null ? u.callKm : '', u.targetShop || '', humanActionLabel(u.action), DAY_SHORT_LABELS[u.dayBucket] || '', key === 'vicinity' ? Boolean(u.shopTruckEligible) : '', humanCategoryLabel(u.repairCategory), Boolean(u.isFraOverdue), Boolean(ov.confirmedAddressed), u.notification || '', ov.plannerNote || ''].map(csvEscape).join(','));
    }
  }
  lines.push(csvEscape(`# Trail-Only Shop Breakdown | ${anchorDate} | ${callKeys().length} shop calls | ${n} unit row(s)`));
  return lines.join('\n');
}
