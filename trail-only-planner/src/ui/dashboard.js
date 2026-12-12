/** KPI cards, the 10-shop pit availability strip and the capacity / carryover matrix. */
import { isOldNote } from '../core/filters.js';
import { appState } from './state.js';
import { SHOP_CODES } from '../core/constants.js';
import { escapeHtml } from '../core/format.js';

export function renderShopOverviewStrip() {
  const grid = document.getElementById('shopOverviewGrid'); if (!grid) return;
  grid.innerHTML = SHOP_CODES.map(code => {
    const sc = appState.shopConfigs[code], st = appState.shopStats[code] || { netService: 0, netHeavy: 0, usedService: 0, usedHeavy: 0, deferredOverflow: 0 };
    const svcPct = st.netService > 0 ? Math.min(100, Math.round((st.usedService / st.netService) * 100)) : (st.usedService > 0 ? 100 : 0);
    const bayPct = st.netHeavy > 0 ? Math.min(100, Math.round((st.usedHeavy / st.netHeavy) * 100)) : (st.usedHeavy > 0 ? 100 : 0);
    return `<button type="button" class="shop-mini-btn ${appState.shopFilter.has(code) ? 'active' : ''}" data-strip-shop="${code}" title="Toggle ${escapeHtml(sc.name)} (${code})"><div style="display:flex;align-items:center;justify-content:space-between;width:100%;"><span class="mono" style="font-weight:700;font-size:12px;">${code}</span>${st.deferredOverflow > 0 ? `<span class="badge badge-amber">+${st.deferredOverflow} Full</span>` : `<span class="muted" style="font-size:10.5px;">${escapeHtml(sc.name.split(' ')[0])}</span>`}</div><div class="shop-meter-row"><span>Svc Pit</span><span class="mono">${st.usedService}/${st.netService}</span></div><div class="shop-meter-bar"><div class="shop-meter-fill ${(st.netService === 0 || st.usedService >= st.netService) ? 'full' : ''}" style="width:${svcPct}%;"></div></div><div class="shop-meter-row"><span>Hvy Bay</span><span class="mono">${st.usedHeavy}/${st.netHeavy}</span></div><div class="shop-meter-bar"><div class="shop-meter-fill ${(st.netHeavy === 0 || st.usedHeavy >= st.netHeavy) ? 'full' : ''}" style="width:${bayPct}%;"></div></div></button>`;
  }).join('');
}
export function renderKpis() {
  const u = appState.plannedUnits;
  let o0=0,o1=0,t1=0,t2=0,t3=0,t3b=0,fra=0,nf=0,th=0,tt=0,sd=0,cm=0;
  for (const x of u) {
    if (x.slotAllocated && x.dayBucket === 'DAY_0') o0++; if (x.slotAllocated && x.dayBucket === 'DAY_1') o1++;
    if (x.tier === 'T1_AT_SHOP_STATIONARY') t1++; if (x.tier === 'T2_AT_SHOP_OUTBOUND') t2++;
    if (x.tier.startsWith('T3')) t3++; if (x.tier === 'T3B_INBOUND_SHOP_MISMATCH') t3b++;
    if (x.isFraOverdue) fra++; if (x.isNonFraOverdue) nf++; if (x.hasTruncatedText) tt++;
    if (x.needsSapLongText) th++; if (x.action === 'DEFER_EXCEEDS_SLOT_CAP') sd++; if (x.action === 'DEFER_CAPABILITY_MISMATCH') cm++;
  }
  document.getElementById('kpiTotalUnits').textContent = String(u.length); document.getElementById('kpiDedupInfo').textContent = `${appState.rawRows.length} raw rows`;
  document.getElementById('kpiOpp01d').textContent = String(o0 + o1); document.getElementById('kpiOpp01dSub').textContent = `Today:${o0} · +1d:${o1}`;
  document.getElementById('kpiT1T3').textContent = String(t1 + t2 + t3); document.getElementById('kpiT1T3Sub').textContent = `T1:${t1} · T2:${t2} · T3:${t3}`;
  document.getElementById('kpiEscapeMismatch').textContent = String(t2 + t3b); document.getElementById('kpiEscapeSub').textContent = `T2:${t2} · T3B:${t3b}`;
  document.getElementById('kpiFraOverdue').textContent = String(fra); document.getElementById('kpiNonFraSub').textContent = `${nf} Non-FRA`;
  document.getElementById('kpiTruncHold').textContent = String(th); document.getElementById('kpiTruncTotalSub').textContent = `${tt} w/ -MORE`;
  document.getElementById('kpiSlotDeferred').textContent = String(sd); document.getElementById('kpiCapMismatchSub').textContent = `${cm} Cap Mismatch`;
  const cv = document.getElementById('kpiComplianceVal'), cs = document.getElementById('kpiComplianceSub'), cf = document.getElementById('kpiComplianceFoot'), ar = appState.complianceAuditResult;
  if (ar && appState.previousPlan) {
    cv.textContent = `${ar.compliancePct}%`; cv.className = 'kpi-value ' + (ar.compliancePct >= 85 ? 'good' : (ar.compliancePct >= 50 ? 'warn' : 'danger'));
    cs.className = 'badge ' + (ar.escaped > 0 ? 'badge-amber' : 'badge-green'); cs.textContent = `Closed:${ar.closed} · Staged:${ar.staged} · Esc:${ar.escaped}`;
    cf.textContent = ar.escaped > 0 ? `Click to inspect ${ar.escaped} escaped unit(s)` : `100% compliant vs ${appState.previousPlan.anchorDate}`;
  } else { cv.textContent = '—'; cv.className = 'kpi-value'; cs.className = 'badge badge-green'; cs.textContent = 'No Prev Plan'; cf.textContent = 'Load Previous Plan (.json) to Audit'; }
  const on = document.getElementById('kpiOldNotes');
  if (on) { const old = u.filter(x => isOldNote(x, appState.oldNoteDays)); on.textContent = String(old.length); document.getElementById('kpiOldNotesSub').textContent = `${old.filter(x => x.isFraOverdue).length} FRA overdue`; const di = document.getElementById('kpiOldDays'); if (document.activeElement !== di) di.value = String(appState.oldNoteDays); }
  document.querySelectorAll('.kpi-card').forEach(c => c.classList.toggle('active', c.getAttribute('data-kpi') === appState.activeKpiFilter));
}
export function renderStepper(c, f, v) { return `<div class="stepper"><button type="button" data-step="-1" data-shop="${c}" data-field="${f}">−</button><input type="number" min="0" max="999" value="${v}" data-shop="${c}" data-num="${f}"><button type="button" data-step="1" data-shop="${c}" data-field="${f}">+</button></div>`; }
export function renderCapacityTable() {
  document.getElementById('capacityTableBody').innerHTML = SHOP_CODES.map(c => {
    const sc = appState.shopConfigs[c], st = appState.shopStats[c] || { netService: 0, netHeavy: 0, usedService: 0, usedHeavy: 0 };
    return `<tr><td><span class="badge badge-dark">${c}</span></td><td><strong>${escapeHtml(sc.name)}</strong></td><td class="mono">${escapeHtml(sc.lrcMailbox)}</td><td>${renderStepper(c, 'dailyServiceCap', sc.dailyServiceCap)}</td><td>${renderStepper(c, 'carryoverOccupied', sc.carryoverOccupied)}</td><td class="num"><strong>${st.netService}</strong> <span class="muted">(${st.usedService} used)</span></td><td>${renderStepper(c, 'dailyHeavyBayCap', sc.dailyHeavyBayCap)}</td><td>${renderStepper(c, 'heavyCarryoverOccupied', sc.heavyCarryoverOccupied)}</td><td class="num"><strong>${st.netHeavy}</strong> <span class="muted">(${st.usedHeavy} used)</span></td><td><input type="checkbox" data-shop="${c}" data-bool="lvvrCertified" ${sc.lvvrCertified ? 'checked' : ''}></td><td><input type="checkbox" data-shop="${c}" data-bool="metroTransferEnabled" ${sc.metroTransferEnabled ? 'checked' : ''}></td></tr>`;
  }).join('');
}
