/** Text, label and badge formatting shared by every view and export (pure: returns strings). */
import { HUMAN_ACTION_LABELS, HUMAN_CATEGORY_LABELS, FRIENDLY_STATION_NAMES, DAY_SHORT_LABELS } from './constants.js';

export function escapeHtml(s) { return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
export function csvEscape(val) { const s = String(val === null || val === undefined ? '' : val); return (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) ? '"' + s.replace(/"/g, '""') + '"' : s; }
export function actionBadgeClass(a) {
  if (a === 'FLAG_FRA_COMPLIANCE_INTERCEPT') return 'badge-red';
  if (['DEFER_EXCEEDS_SLOT_CAP', 'VERIFY_SAP_LONG_TEXT_HOLD', 'PROTECTED_ROUTE_HOLD', 'DEFER_CAPABILITY_MISMATCH', 'INTERCEPT_BEFORE_DEPARTURE'].includes(a)) return 'badge-amber';
  if (['SHOP_NOW_IN_YARD', 'STAGE_SERVICE_TRACK', 'STAGE_SHOP_BAY', 'REALIGN_SHOP_TAG_AND_STAGE', 'AUTO_TAG_AND_STAGE', 'RETARGET_TO_DEST_SHOP'].includes(a)) return 'badge-green';
  return (a === 'METRO_MOBILE_OR_TRANSFER' || a === 'REFER_TO_MOTIVE_POWER') ? 'badge-blue' : '';
}
export function shortTierLabel(t) {
  return ({ T1_AT_SHOP_STATIONARY: 'T1 · Shop Yard', T2_AT_SHOP_OUTBOUND: 'T2 · Shop Outbound', T3A_INBOUND_SHOP_MATCHED: 'T3A · Inbound Match', T3B_INBOUND_SHOP_MISMATCH: 'T3B · Tag Mismatch', T3C_INBOUND_SHOP_UNTAGGED: 'T3C · Inbound Free', T4A_INBOUND_METRO_TAGGED: 'T4A · Metro Tagged', T4B_INBOUND_METRO_UNTAGGED: 'T4B · Metro Free', T4C_AT_METRO_STATIONARY: 'T4C · Metro Yard', T5_ON_TRAIN_NON_SHOP: 'T5 · Road Cycle', T6_YARD_STATIONARY_NON_SHOP: 'T6 · Non-Shop Yard' })[t] || t;
}
export function formatStationDisplay(c) { return !c ? '—' : (FRIENDLY_STATION_NAMES[c] ? `${FRIENDLY_STATION_NAMES[c]} (${c})` : c); }
export function friendlyLocationShort(c) { return !c ? '—' : (FRIENDLY_STATION_NAMES[c] || c); }
export function formatDayOffsetToken(o) { return (o === null || o === undefined || o === 0) ? '0d' : (o > 0 ? `+${o}d` : `${o}d`); }
export function humanActionLabel(c) { return HUMAN_ACTION_LABELS[c] || c; }
export function humanCategoryLabel(c) { return HUMAN_CATEGORY_LABELS[c] || c; }
export function formatEmailEtaText(u) {
  if (u.etaOverride) return `${DAY_SHORT_LABELS[u.etaOverride]} (set by planner${u.train && u.trainEta ? '; report ETA ' + u.trainEta : ''})`;
  if (!u.train) return `In Yard Now (0d · ${u.hoursAtPresent}h dwell)`;
  if (!u.trainEta) return '—';
  const o = u.etaOffsetDays;
  return o === null ? u.trainEta : (o < 0 ? `${u.trainEta} (Past ETA ${o}d)` : (o === 0 ? `${u.trainEta} (Today 0d)` : (o === 1 ? `${u.trainEta} (Tomorrow +1d)` : `${u.trainEta} (+${o}d)`)));
}

export function formatArrivalBadge(u) {
  if (u.etaOverride) return `<span class="badge badge-blue" title="ETA window set by the planner">✎ ${escapeHtml(DAY_SHORT_LABELS[u.etaOverride])}</span><div class="muted" style="font-size:11px;margin-top:2px;">${u.train ? 'Report ETA ' + escapeHtml(u.trainEta || '—') : 'In yard: ' + escapeHtml(friendlyLocationShort(u.canonPresent))}</div>`;
  if (u.isPresentYardCapture) {
    const sl = u.targetShop || u.presDirectShop || friendlyLocationShort(u.canonPresent);
    if (!u.train) return `<span class="badge badge-green">At ${escapeHtml(sl)} Now (0d · ${u.hoursAtPresent}h)</span>`;
    if (u.outboundMissFallback) {
      const fb = u.outboundMissFallback, ot = formatDayOffsetToken(fb.destEtaOffsetDays);
      return (fb.hasRepairDestFallback ? `<span class="badge badge-blue">At ${escapeHtml(sl)} Now (0d)</span><div style="font-size:11px;margin-top:3px;color:var(--blue-ink);font-weight:600;">IF MISSED (0d) → ${escapeHtml(fb.fallbackShop)} in ${escapeHtml(ot)}</div>`
        : `<span class="badge badge-amber">At ${escapeHtml(sl)} Now (0d)</span><div style="font-size:11px;margin-top:3px;color:var(--red-ink);font-weight:600;">MUST INTERCEPT (0d) → ${escapeHtml(fb.blockReason || ('Non-Shop (' + ot + ')'))}</div>`);
    }
    return `<span class="badge badge-green">At ${escapeHtml(sl)} Now (0d)</span>`;
  }
  if (!u.train) return u.targetShop ? `<span class="badge">Stationary @ ${escapeHtml(friendlyLocationShort(u.canonPresent))} (${u.hoursAtPresent}h)</span><div class="muted" style="font-size:11px;margin-top:2px;">Remote → ${escapeHtml(u.targetShop)} (0d)</div>` : `<span class="badge">In Yard Now (${u.hoursAtPresent}h)</span>`;
  if (!u.trainEta) return `<span class="muted">—</span>`;
  const o = u.etaOffsetDays;
  const wc = o === null ? '' : (o < 0 ? `<span class="badge badge-red">Past ETA (${o}d)</span>` : (o === 0 ? `<span class="badge badge-green">Arrives Today (0d)</span>` : (o === 1 ? `<span class="badge badge-green">Tomorrow (+1d)</span>` : (o <= 3 ? `<span class="badge badge-green">In +${o}d</span>` : `<span class="badge">In +${o}d (4d+ Watch)</span>`))));
  return `<div class="mono" style="font-size:11.5px;">${escapeHtml(u.trainEta)}</div><div style="margin-top:2px;">${wc}</div>`;
}
export function formatInspectorArrivalSummary(u) {
  if (u.etaOverride) return `${DAY_SHORT_LABELS[u.etaOverride]} (set by planner) | Report: ${u.train ? (u.trainEta || 'no ETA') + (u.etaOffsetDaysReport != null ? ' (' + (u.etaOffsetDaysReport >= 0 ? '+' : '') + u.etaOffsetDaysReport + 'd)' : '') : 'in yard at ' + formatStationDisplay(u.canonPresent)}`;
  if (u.isPresentYardCapture) {
    const sp = u.targetShop || friendlyLocationShort(u.canonPresent);
    if (!u.train) return `At ${sp} Now (0d · ${u.hoursAtPresent}h dwell)`;
    if (u.outboundMissFallback) {
      const fb = u.outboundMissFallback, ot = formatDayOffsetToken(fb.destEtaOffsetDays), df = friendlyLocationShort(fb.canonDest);
      return fb.hasRepairDestFallback ? `At ${sp} Now (0d) | IF MISSED (0d): Arrives ${fb.fallbackShop} (${df}) in ${ot}` : `At ${sp} Now (0d) | MUST INTERCEPT (0d): ${fb.outboundTrain} -> ${df} (${ot})`;
    }
    return `At ${sp} Now (0d)`;
  }
  return !u.train ? `Stationary @ ${formatStationDisplay(u.canonPresent)} (${u.hoursAtPresent}h)` : formatEmailEtaText(u);
}
