/** Triage workbench filtering: KPI card, free-text search and the 7 multi-select filters (OR within, AND across). */
import { MULTI_FILTER_KEYS, MULTI_FILTER_DEFS } from './constants.js';

export function matchesSingleOption(u, fk, val) {
  if (fk === 'etaFilter') return u.etaWindowKey === val;
  if (fk === 'tierFilter') return val === 'T3_GROUP' ? u.tier.startsWith('T3') : (val === 'T4_GROUP' ? u.tier.startsWith('T4') : (val === 'LINEPOINT_SHOP_TRUCK' ? Boolean(u.shopTruckEligible) : u.tier === val));
  if (fk === 'shopFilter') return val === 'NONE' ? u.targetShop === null : u.targetShop === val;
  if (fk === 'locoTypeFilter') return u.locoType === val;
  if (fk === 'categoryFilter') return u.repairCategory === val;
  if (fk === 'actionFilter') return u.action === val;
  if (fk === 'confirmFilter') { const c = Boolean(u.override && u.override.confirmedAddressed === true); return val === 'CONFIRMED' ? c : !c; }
  return true;
}
export function matchesMultiFilterSet(u, fk, set) { if (!set || set.size === 0) return true; for (const v of set) if (matchesSingleOption(u, fk, v)) return true; return false; }
/** True when some multi-select filter is restricted (Select All counts as unrestricted). */
export function hasAnyMultiFilterActive(st) {
  return MULTI_FILTER_KEYS.some(k => {
    const s = st[k], def = MULTI_FILTER_DEFS[k];
    return Boolean(s && def && s.size > 0 && s.size < def.options.length);
  });
}
export function getEscapedUnitIdSet(auditResult) { const s = new Set(); if (auditResult?.auditList) for (const r of auditResult.auditList) if (r.status === 'ESCAPED') s.add(r.id); return s; }
export function filterUnitsWithState(units, st) {
  const q = (st.searchQuery || '').trim().toUpperCase(), esc = st.activeKpiFilter === 'COMPLIANCE' ? getEscapedUnitIdSet(st.complianceAuditResult) : null;
  return units.filter(u => {
    if (st.activeKpiFilter === 'OPP_0_1D' && !(u.slotAllocated && (u.dayBucket === 'DAY_0' || u.dayBucket === 'DAY_1'))) return false;
    if (st.activeKpiFilter === 'T1_T3' && !(u.tier === 'T1_AT_SHOP_STATIONARY' || u.tier === 'T2_AT_SHOP_OUTBOUND' || u.tier.startsWith('T3'))) return false;
    if (st.activeKpiFilter === 'ESCAPE_MISMATCH' && !(u.tier === 'T2_AT_SHOP_OUTBOUND' || u.tier === 'T3B_INBOUND_SHOP_MISMATCH')) return false;
    if (st.activeKpiFilter === 'FRA_OVERDUE' && !u.isFraOverdue) return false;
    if (st.activeKpiFilter === 'TRUNCATION_HOLD' && !u.needsSapLongText) return false;
    if (st.activeKpiFilter === 'SLOT_DEFERRED' && u.action !== 'DEFER_EXCEEDS_SLOT_CAP') return false;
    if (st.activeKpiFilter === 'COMPLIANCE' && (!esc || !esc.has(u.id))) return false;
    if (st.activeKpiFilter === 'OLD_NOTES' && !isOldNote(u, st.oldNoteDays)) return false;
    for (const fk of MULTI_FILTER_KEYS) if (!matchesMultiFilterSet(u, fk, st[fk])) return false;
    if (q && ![u.id, u.train || '', u.canonPresent || '', u.rawPresent || '', u.canonDest || '', u.rawDest || '', u.notification, u.comments, u.rawShop || '', u.targetShop || ''].join(' ').toUpperCase().includes(q)) return false;
    return true;
  });
}

/** View 4: shop-truck eligible linepoint units, by readiness and region filters. */
export function getFilteredShopTruckUnits(st) {
  return st.plannedUnits.filter(u => u.shopTruckEligible && (st.shopTruckReadinessFilter === 'ALL' || u.shopTruckReadiness === st.shopTruckReadinessFilter) && (st.shopTruckRegionFilter === 'ALL' || u.region === st.shopTruckRegionFilter));
}

/** View 5: note-diff records by status filter and search text. */
export function getFilteredCompareRecords(st, diff) {
  if (!diff?.records) return [];
  const status = st.compareFilterStatus || 'CHANGES', q = (st.compareSearchQuery || '').trim().toUpperCase();
  return diff.records.filter(r => {
    if (status === 'CHANGES' && r.diffStatus !== 'NEW' && r.diffStatus !== 'CLOSED') return false;
    if (status === 'NEW' && r.diffStatus !== 'NEW') return false;
    if (status === 'CLOSED' && r.diffStatus !== 'CLOSED') return false;
    if (status === 'PERSISTENT' && r.diffStatus !== 'PERSISTENT') return false;
    return !q || [r.id, r.notification, r.comments, r.currLocation || '', r.prevLocation || '', r.train || '', r.shop || ''].join(' ').toUpperCase().includes(q);
  });
}

/** Rebuild: the defect notification is older than `days` (trail-only hours count from the notification). Default 30 days. */
export const OLD_NOTE_DAYS_DEFAULT = 30;
export function isOldNote(u, days) {
  const d = Number.isFinite(days) && days > 0 ? days : OLD_NOTE_DAYS_DEFAULT;
  return Number(u.trailOnlyHours) > d * 24;
}
