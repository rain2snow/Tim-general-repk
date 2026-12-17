/**
 * The 5 CSV exports (worklist, shop instructions, compliance audit, shop truck, note diff). Each ends
 * with a "# ..." audit stamp line; `st` is the app state (anchor date, shop configs, config hash, ...).
 */
import { SHOP_CODES, DAY_SHORT_LABELS, SECTION_SHORT_NAMES } from './constants.js';
import { StateVault } from './vault.js';
import { escapeHtml, csvEscape, shortTierLabel, humanActionLabel, humanCategoryLabel, formatStationDisplay, formatEmailEtaText } from './format.js';
import { getFilteredShopTruckUnits, getFilteredCompareRecords } from './filters.js';
import { buildLrcEligibleIndex, lrcScopeShops } from './lrcHtml.js';

export function buildShopTruckCsvString(st) {
  const list = getFilteredShopTruckUnits(st), lines = ['LINEPOINT_STATION,READINESS,REGION,SUBREGION,UNIT_ID,LOCO_TYPE,COMMITTED_TO_ADDRESS,WORK_TYPE,LVVR_REQUIRED,TRAIL_ONLY_HOURS,CURRENT_LOCATION,TRAIN,ETA_WINDOW,DEFECT_NOTIFICATION,COMMENTS,PLANNER_NOTE'];
  for (const u of list) lines.push([formatStationDisplay(u.shopTruckStation), u.shopTruckReadiness === 'STATIONARY_NOW' ? 'Stationary Now (T6)' : 'Inbound to Linepoint (T5)', u.region, u.subregion, u.id, u.locoType, u.override?.confirmedAddressed ? 'COMMITTED' : 'PENDING', humanCategoryLabel(u.repairCategory), u.isLvvrDefect ? 'YES' : 'NO', u.trailOnlyHours, formatStationDisplay(u.canonPresent), u.train || '', u.shopTruckReadiness === 'STATIONARY_NOW' ? `Ready Now (${u.hoursAtPresent}h)` : formatEmailEtaText(u), u.notification, u.comments, u.override?.plannerNote || ''].map(csvEscape).join(','));
  lines.push(csvEscape(`# Linepoint Shop Truck Worklist | ${list.length} unit(s) | ${StateVault.formatAuditStamp(st, st.configHash)}`));
  return { csv: lines.join('\n'), count: list.length };
}
export function buildCompareDiffCsvString(st) {
  const d = st.noteDiffResult, lines = ['DIFF_STATUS,CHANGE_TYPE,UNIT_ID,LOCO_TYPE,NOTIFICATION,NOTIF_DATE,TRAIL_ONLY_HOURS,HOURS_DELTA,PREV_LOCATION,CURR_LOCATION,TRAIN,TRAIN_DESTINATION,SHOP,REGION,COMMENTS'], rows = getFilteredCompareRecords(st, d);
  for (const r of rows) lines.push([r.diffStatus, r.subType, r.id, r.locoType, r.notification, r.notifDate || '', r.trailOnlyHours, r.hoursDelta !== null ? r.hoursDelta : '', r.prevLocation || '', r.currLocation || '', r.train || '', r.trainDest || '', r.shop || '', r.region || '', r.comments || ''].map(csvEscape).join(','));
  if (d) {
    const sign = d.netDelta > 0 ? '+' : '';
    lines.push(csvEscape(`# 2-File Note Diff | File A: ${d.fileAName} (${d.totalA} notes) -> File B: ${d.fileBName} (${d.totalB} notes) | New=+${d.newCount}, Closed=-${d.closedCount}, Open=${d.persistentCount}, Net=${sign}${d.netDelta} | Locomotives: ${d.newLocoCount} with new notes (${d.newUnitsCount} new to report), ${d.closedLocoCount} with closed notes (${d.clearedUnitsCount} cleared off report)`));
  }
  return { csv: lines.join('\n'), count: rows.length };
}

export function buildPlannedCsvString(st) {
  const lines = ['LOCOMOTIVE,LOCO_TYPE,STATUS,REGION,SUBREGION,TIER,TARGET_SHOP,RAW_SHOP,PLAN_ACTION,COMMITTED_TO_ADDRESS,SLOT_POOL,SLOT_RANK,REPAIR_CATEGORY,FRA_OVERDUE,NON_FRA_OVERDUE,TRUNCATION_HOLD,PROTECTED_ROUTE,TRAIL_ONLY_HOURS,CANON_PRESENT,HOURS_AT_PRESENT,TRAIN,CANON_DEST,TRAIN_ETA,ETA_OFFSET_DAYS,ETA_WINDOW_KEY,NOTIFICATION,COMMENTS,PLANNER_NOTE'];
  for (const u of st.plannedUnits) lines.push([u.id, u.locoType, u.status, u.region, u.subregion, u.tier, u.targetShop || '', u.rawShop || '', u.action, Boolean(u.override?.confirmedAddressed), u.slotPool, u.slotRank ?? '', u.repairCategory, u.isFraOverdue, u.isNonFraOverdue, u.needsSapLongText, u.isProtectedRoute, u.trailOnlyHours, u.canonPresent || '', u.hoursAtPresent, u.train || '', u.canonDest || '', u.trainEta || '', u.etaOffsetDays ?? '', u.etaWindowKey, u.notification, u.comments, u.override?.plannerNote || ''].map(csvEscape).join(','));
  lines.push(csvEscape('# ' + StateVault.formatAuditStamp(st, st.configHash)));
  return lines.join('\n');
}
export function buildComplianceAuditCsvString(st) {
  const res = st.complianceAuditResult, lines = ['LOCOMOTIVE,LOCO_TYPE,PLANNED_SHOP,PLANNED_ACTION,REPAIR_CATEGORY,ACTUAL_LOCATION,ACTUAL_TRAIN,COMPLIANCE_STATUS,PREVIOUS_PLANNER_NOTE'];
  if (res?.auditList) {
    for (const r of res.auditList) lines.push([r.id, r.locoType, r.plannedShop || '', r.plannedAction, r.repairCategory, r.actualLocation, r.actualTrain || '', r.status, r.prevNote || ''].map(csvEscape).join(','));
    const prevDate = st.previousPlan ? st.previousPlan.anchorDate : 'N/A';
    const prevHash = (st.previousPlan && st.previousPlan.configHash) ? st.previousPlan.configHash : 'N/A';
    lines.push(csvEscape(`# Shift Compliance Audit | PrevAnchor: ${prevDate} (${prevHash}) -> CurrAnchor: ${st.anchorDate} (${st.configHash}) | Compliance: ${res.compliancePct}% (Closed=${res.closed}, Staged=${res.staged}, Escaped=${res.escaped})`));
  }
  return lines.join('\n');
}
export function buildShopInstructionsCsvString(st, scope) {
  const s = scope || st.selectedLrcShop || 'SYM', cfg = st.lrcEmailConfig || StateVault.cloneDefaultLrcEmailConfig(), idx = buildLrcEligibleIndex(st.plannedUnits, st.winterPriorityActive);
  let target = s === 'ALL' ? (cfg.sections.SEC_C ? idx.unassigned : []).concat(...SHOP_CODES.map(c => idx.byShop[c])) : (s === 'UNASSIGNED_NOC' ? (cfg.sections.SEC_C ? idx.unassigned : []) : [].concat(...lrcScopeShops(s).map(c => idx.byShop[c] || [])));
  const scoped = target.filter(u => cfg.days[u.dayBucket] && cfg.sections[u.poolKey]);
  const lines = ['SHOP_CODE,SHOP_NAME,LRC_MAILBOX,DAY_BUCKET,WORK_POOL,SLOT_RANK,UNIT_ID,LOCO_TYPE,COMMITTED_TO_ADDRESS,SITUATION,SHOP_INSTRUCTION,WORK_TYPE,LVVR_REQUIRED,TRAIL_ONLY_HOURS,CURRENT_LOCATION,TRAIN,TRAIN_DESTINATION,ETA_WINDOW,DEFECT_NOTIFICATION,COMMENTS,PLANNER_NOTE'];
  for (const u of scoped) { const sc = u.targetShop ? st.shopConfigs[u.targetShop] : null; lines.push([u.targetShop || 'NOC_UNASSIGNED', sc ? sc.name : 'NOC', sc ? sc.lrcMailbox : 'NOC-MP-DESK', DAY_SHORT_LABELS[u.dayBucket], SECTION_SHORT_NAMES[u.poolKey], u.slotRank ?? '', u.id, u.locoType, u.override?.confirmedAddressed ? 'COMMITTED' : 'PENDING', shortTierLabel(u.tier), humanActionLabel(u.action), humanCategoryLabel(u.repairCategory), u.isLvvrDefect ? 'YES' : 'NO', u.trailOnlyHours, formatStationDisplay(u.canonPresent), u.train || '', formatStationDisplay(u.canonDest), formatEmailEtaText(u), u.notification, u.comments, u.override?.plannerNote || ''].map(csvEscape).join(',')); }
  lines.push(csvEscape(`# Shop Instructions (${s}) | ${scoped.length} unit(s) | ${StateVault.formatLrcEmailAuditStamp(st, st.configHash)}`));
  return { csv: lines.join('\n'), count: scoped.length, scope: s };
}

/** A rich-HTML email body as a standalone .html file: opens in any browser, and Ctrl+A / Ctrl+C pastes it formatted into Outlook. */
export function richHtmlDocument(title, bodyHtml, to) {
  return `<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head><body style="margin:16px;background:#FFFFFF;">${to ? `<p style="font-family:Segoe UI,Arial,sans-serif;font-size:12px;color:#52565B;margin:0 0 8px;">To: ${escapeHtml(to)}</p>` : ''}${bodyHtml}</body></html>\n`;
}
