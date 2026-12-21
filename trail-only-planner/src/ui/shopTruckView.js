/** View 4: linepoint units a mobile shop truck can fix (T6 stationary now, T5 inbound). */
import { appState } from './state.js';
import { escapeHtml, humanCategoryLabel, formatStationDisplay, formatArrivalBadge } from '../core/format.js';
import { getFilteredShopTruckUnits } from '../core/filters.js';
import { committedBadge } from './accountabilityView.js';

export function renderShopTruckView() {
  document.getElementById('shopTruckCount').textContent = String(appState.plannedUnits.filter(u => u.shopTruckEligible).length);
  const tbody = document.getElementById('shopTruckTableBody'), emptyEl = document.getElementById('shopTruckEmptyState');
  const filtered = getFilteredShopTruckUnits(appState).slice().sort((a, b) => ((a.shopTruckReadiness === 'STATIONARY_NOW' ? 0 : 1) - (b.shopTruckReadiness === 'STATIONARY_NOW' ? 0 : 1)) || ((a.shopTruckStation || '') < (b.shopTruckStation || '') ? -1 : 1));
  document.getElementById('exportShopTruckCsvBtn').disabled = !filtered.length;
  if (!filtered.length) { tbody.innerHTML = ''; emptyEl.style.display = 'block'; return; }
  emptyEl.style.display = 'none'; let html = '', lg = '';
  for (const u of filtered) {
    const gk = u.shopTruckReadiness === 'STATIONARY_NOW' ? 'Stationary at Linepoint Now (T6 — Ready for Mobile Shop Truck Dispatch)' : 'Inbound to Linepoint (T5 — Coordinate Mobile Shop Truck at Destination)';
    if (gk !== lg) { lg = gk; html += `<tr><td colspan="8" style="background:${u.shopTruckReadiness === 'STATIONARY_NOW' ? 'var(--green-bg)' : 'var(--blue-bg)'};color:${u.shopTruckReadiness === 'STATIONARY_NOW' ? 'var(--green-ink)' : 'var(--blue-ink)'};font-weight:700;padding:7px 10px;border-bottom:1px solid var(--border);">${escapeHtml(gk)}</td></tr>`; }
    const ic = Boolean(u.override?.confirmedAddressed), sd = formatStationDisplay(u.shopTruckStation);
    html += `<tr data-unit-id="${escapeHtml(u.id)}"><td class="mono"><strong>${escapeHtml(u.id)}</strong><br><span class="row-edit-link">Edit ▸</span></td><td class="mono">${escapeHtml(u.locoType)}</td><td><strong>${escapeHtml(sd)}</strong><div class="muted" style="font-size:11px;">${escapeHtml(u.region)} · ${escapeHtml(u.subregion)}</div></td><td>${u.shopTruckReadiness === 'STATIONARY_NOW' ? `<span class="badge badge-green">Stationary Now</span>` : `<span class="badge badge-blue">Inbound Linepoint</span><div class="muted" style="font-size:11px;">${escapeHtml(u.train || '—')} → ${escapeHtml(sd)}</div>`}</td><td>${escapeHtml(humanCategoryLabel(u.repairCategory))}</td><td class="num">${u.trailOnlyHours.toLocaleString()}h</td><td>${u.shopTruckReadiness === 'STATIONARY_NOW' ? `<span class="badge">Ready Now (${u.hoursAtPresent}h)</span>` : formatArrivalBadge(u)}</td><td class="defect-cell"><div>${escapeHtml(u.notification)}</div>${ic && u.commitment ? `<div style="margin-top:4px;">${committedBadge(u)}</div>` : ''}<div style="margin-top:4px;"><button type="button" class="inline-act-btn ${ic ? 'active-toggle' : ''}" data-inline-act="confirmaddressed" data-unit="${escapeHtml(u.id)}">${ic ? '✓ Committed (Undo)' : '✓ Commit to Address'}</button></div></td></tr>`;
  }
  tbody.innerHTML = html;
}
