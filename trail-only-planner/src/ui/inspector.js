/** The slide-over Unit Inspector: planner decisions / overrides, telemetry and the unit's accountability history. */
import { appState } from './state.js';
import { FACTORY_SHOPS, DAY_SHORT_LABELS, SECTION_SHORT_NAMES } from '../core/constants.js';
import { StateVault } from '../core/vault.js';
import { escapeHtml, shortTierLabel, humanActionLabel, humanCategoryLabel, formatStationDisplay, formatInspectorArrivalSummary } from '../core/format.js';
import { describeShopBasis } from '../core/nearestShop.js';
import { renderTriageExplorer } from './triage.js';
import { renderUnitHistory } from './accountabilityView.js';
import { recomputeAll } from './app.js';

export function openInspector(id) { appState.selectedUnitId = id; renderInspector(id); document.getElementById('inspectorBackdrop').classList.add('open'); document.getElementById('inspectorDrawer').classList.add('open'); renderTriageExplorer(); }
export function closeInspector() { appState.selectedUnitId = null; document.getElementById('inspectorBackdrop').classList.remove('open'); document.getElementById('inspectorDrawer').classList.remove('open'); renderTriageExplorer(); }
export function renderInspector(id) {
  const u = appState.plannedUnits.find(x => x.id === id); if (!u) return;
  document.getElementById('inspUnitTitle').textContent = `${u.id} (${u.locoType} · Status ${u.status})`;
  document.getElementById('inspUnitSub').textContent = `${shortTierLabel(u.tier)} → ${humanActionLabel(u.action)}`;
  const ov = appState.unitOverrides[id] || {};
  document.getElementById('ovConfirmedAddressed').checked = Boolean(ov.confirmedAddressed);
  document.getElementById('ovVerifiedQuickFix').checked = Boolean(ov.verifiedQuickFix);
  const he = document.getElementById('ovHoldIntercept'); he.checked = Boolean(ov.holdInYardIntercept || (ov.manualShopOverride && ov.manualShopOverride === u.presDirectShop)); he.disabled = u.tier !== 'T2_AT_SHOP_OUTBOUND';
  document.getElementById('ovManualShop').value = ov.manualShopOverride || '';
  const pe = document.getElementById('ovPool'); if (pe) pe.value = ov.poolOverride || '';
  const ee = document.getElementById('ovEtaWindow'); if (ee) ee.value = ov.etaWindowOverride || '';
  const ne = document.getElementById('ovPlannerNote'); if (document.activeElement !== ne) ne.value = ov.plannerNote || '';
  const fields = [
    ['Current Location', `${formatStationDisplay(u.canonPresent)} (${u.hoursAtPresent}h dwell)`],
    ['Scheduled Train', u.train ? `${u.train} → ${formatStationDisplay(u.canonDest)}` : 'None (Sitting in Yard)'],
    ['Arrival / Day-0 Window', formatInspectorArrivalSummary(u), Boolean(u.outboundMissFallback)],
    ['ETA Window Bucket', u.etaWindowKey],
    ['LRC Day / Pool', `${DAY_SHORT_LABELS[u.dayBucket] || u.dayBucket} · ${SECTION_SHORT_NAMES[u.poolKey] || u.poolKey}`],
    ['LMS Tag → Planned Shop', `${u.rawShop || 'Unassigned'} → ${u.targetShop ? u.targetShop + ' (' + FACTORY_SHOPS[u.targetShop].name + ')' : (ov.manualShopOverride === 'MP' ? 'Motive Power (NOC-MP-DESK)' : (ov.manualShopOverride === 'NONE' ? 'Not assigned (planner)' : 'None'))}${u.shopBasis ? ' · ' + describeShopBasis(u.shopBasis) : ''}`],
    ['Restricted Duration', `${u.trailOnlyHours.toLocaleString()} hrs (since ${u.notifDate})`],
    ['Region / Territory', `${u.region} · ${u.subregion}`],
    ['Work Classification', `${humanCategoryLabel(u.repairCategory)}${u.isLvvrDefect ? ' [LVVR Required]' : ''}`],
    ['Inspection Status', `${u.isFraOverdue ? 'FRA OVERDUE (Action Required)' : (u.isNonFraOverdue ? 'Non-FRA Overdue' : 'Current')}${u.inspDaysRemaining !== null ? ' · ' + u.inspType + ' due in ' + u.inspDaysRemaining + 'd' : ''}`],
    ['LMS Defect Text', u.notification, true],
    ['LMS Comments', u.comments || 'None', true]
  ];
  document.getElementById('inspTelemetryGrid').innerHTML = fields.map(([k, v, f]) => `<div class="kv-item ${f ? 'full' : ''}"><span class="kv-key">${escapeHtml(k)}</span><span class="kv-val">${escapeHtml(v)}</span></div>`).join('');
  renderUnitHistory(id);
}
export function updateSelectedOverride(mut) {
  const id = appState.selectedUnitId; if (!id) return;
  const c = Object.assign({}, appState.unitOverrides[id] || {}); mut(c);
  appState.unitOverrides[id] = c; appState.unitOverrides = StateVault.cleanOverrides(appState.unitOverrides); recomputeAll();
}
