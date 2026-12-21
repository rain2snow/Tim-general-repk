/** View 1: the Locomotive Triage Workbench (7 multi-select filters, sortable table, inline commit / quick-fix / hold buttons). */
import { appState } from './state.js';
import { MULTI_FILTER_KEYS, MULTI_FILTER_DEFS } from '../core/constants.js';
import { escapeHtml, shortTierLabel, actionBadgeClass, humanActionLabel, humanCategoryLabel, formatStationDisplay, formatArrivalBadge } from '../core/format.js';
import { matchesSingleOption, hasAnyMultiFilterActive, getEscapedUnitIdSet, filterUnitsWithState } from '../core/filters.js';
import { renderKpis, renderShopOverviewStrip } from './dashboard.js';
import { describeShopBasis } from '../core/nearestShop.js';
import { committedBadge } from './accountabilityView.js';

export function getFilteredUnits() { return filterUnitsWithState(appState.plannedUnits, appState); }

export function renderMultiSelectFilters() {
  const units = appState.plannedUnits;
  const activeEl = document.activeElement;
  const focusedKey = activeEl && activeEl.getAttribute ? activeEl.getAttribute('data-ms-key') : null;
  const focusedVal = activeEl && activeEl.getAttribute ? activeEl.getAttribute('data-ms-val') : null;

  for (const key of MULTI_FILTER_KEYS) {
    const host = document.getElementById('ms-' + key), def = MULTI_FILTER_DEFS[key]; if (!host || !def) continue;
    const prevList = host.querySelector('.ms-options-list');
    const prevScrollTop = prevList ? prevList.scrollTop : 0;
    const sel = appState[key], isOpen = appState.openMsDropdown === key;
    const isRestricted = sel.size > 0 && sel.size < def.options.length;
    host.classList.toggle('open', isOpen); host.classList.toggle('has-selection', isRestricted);
    let trig = def.allLabel, pill = '';
    if (sel.size === 1) { const ov = Array.from(sel)[0], f = def.options.find(o => o.value === ov); trig = `${def.label}: ${f ? f.label : ov}`; }
    else if (sel.size > 1 && sel.size < def.options.length) { trig = def.label; pill = `<span class="ms-count-pill">${sel.size}</span>`; }
    const optsHtml = def.options.map(opt => {
      let cnt = 0; for (let i = 0; i < units.length; i++) if (matchesSingleOption(units[i], key, opt.value)) cnt++;
      return `<label class="ms-option"><span class="ms-option-left"><input type="checkbox" data-ms-key="${key}" data-ms-val="${escapeHtml(opt.value)}" ${sel.has(opt.value) ? 'checked' : ''}><span class="ms-option-label" title="${escapeHtml(opt.label)}">${escapeHtml(opt.label)}</span></span><span class="ms-opt-count">${cnt}</span></label>`;
    }).join('');
    host.innerHTML = `<button type="button" class="ms-trigger" data-ms-toggle="${key}" aria-haspopup="listbox" aria-expanded="${isOpen ? 'true' : 'false'}"><span>${escapeHtml(trig)}</span>${pill}<span class="ms-caret">▾</span></button><div class="ms-panel" role="listbox" aria-multiselectable="true" aria-label="${escapeHtml(def.label)}"><div class="ms-panel-head"><span>${escapeHtml(def.label)}${isRestricted ? ' (' + sel.size + ' selected)' : ' (All)'}</span><span class="ms-head-actions"><button type="button" class="ms-head-btn" data-ms-all="${key}">Select All</button><button type="button" class="ms-head-btn" data-ms-clear="${key}">Clear</button></span></div><div class="ms-options-list">${optsHtml}</div></div>`;
    if (isOpen) {
      const newList = host.querySelector('.ms-options-list');
      if (newList && prevScrollTop > 0) newList.scrollTop = prevScrollTop;
      if (focusedKey === key && focusedVal) {
        const targetCb = host.querySelector(`input[data-ms-key="${key}"][data-ms-val="${CSS.escape(focusedVal)}"]`);
        if (targetCb) targetCb.focus({ preventScroll: true });
      }
    }
  }
}

export function renderTriageExplorer() {
  const filtered = getFilteredUnits(), key = appState.sortKey, dir = appState.sortAsc ? 1 : -1;
  document.querySelectorAll('#triageTable th.sortable').forEach(th => {
    const ck = th.getAttribute('data-sort'), bl = th.textContent.replace(/\s*[↕↑↓]$/, '');
    th.textContent = bl + (ck === key ? (appState.sortAsc ? ' ↑' : ' ↓') : ' ↕');
  });
  filtered.sort((a, b) => {
    let va = key === 'etaOffsetDays' && a.isPresentYardCapture ? 0 : a[key], vb = key === 'etaOffsetDays' && b.isPresentYardCapture ? 0 : b[key];
    if (va === null || va === undefined) va = key === 'etaOffsetDays' ? 99999 : '';
    if (vb === null || vb === undefined) vb = key === 'etaOffsetDays' ? 99999 : '';
    if (typeof va === 'number' && typeof vb === 'number') { if (va !== vb) return (va - vb) * dir; }
    else if (String(va) !== String(vb)) return (String(va) < String(vb) ? -1 : 1) * dir;
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
  });
  const isF = filtered.length !== appState.plannedUnits.length || appState.activeKpiFilter !== 'ALL' || hasAnyMultiFilterActive(appState) || appState.searchQuery.trim() !== '';
  document.getElementById('explorerFilteredCount').textContent = String(filtered.length);
  document.getElementById('activeFilterSummary').textContent = isF ? `Showing ${filtered.length} of ${appState.plannedUnits.length} locomotives` : `Showing all ${appState.plannedUnits.length} locomotives`;
  const qb = document.getElementById('quickResetViewBtn'); if (qb) { qb.style.display = isF ? 'inline-flex' : 'none'; qb.textContent = `Show All ${appState.plannedUnits.length}`; }
  const tbody = document.getElementById('triageTableBody'), emptyEl = document.getElementById('triageEmptyState');
  if (filtered.length === 0) { tbody.innerHTML = ''; emptyEl.style.display = 'block'; emptyEl.innerHTML = '<h4>No locomotives match current multi-select filters</h4><div>Uncheck filter selections or click "Reset Filters" to restore all units.</div>'; return; }
  emptyEl.style.display = 'none';
  const esc = getEscapedUnitIdSet(appState.complianceAuditResult);
  tbody.innerHTML = filtered.map(u => {
    const rc = [];
    if (u.isFraOverdue || esc.has(u.id)) rc.push('row-fra');
    else if (['DEFER_EXCEEDS_SLOT_CAP', 'VERIFY_SAP_LONG_TEXT_HOLD', 'PROTECTED_ROUTE_HOLD', 'DEFER_CAPABILITY_MISMATCH'].includes(u.action)) rc.push('row-warn');
    if (u.id === appState.selectedUnitId) rc.push('row-selected');
    let sc = u.targetShop ? `<span class="badge badge-dark">${u.targetShop}</span>` : `<span class="muted">—</span>`;
    if (u.rawShop && u.targetShop && u.rawShop !== u.targetShop) sc += ` <span class="muted" style="font-size:11px;">← was ${escapeHtml(u.rawShop)}</span>`;
    else if (!u.rawShop && u.targetShop && u.tier.startsWith('T3C')) sc += ` <span class="badge badge-blue">Auto-Tagged</span>`;
    if (u.override && u.override.manualShopOverride === 'MP') sc = `<span class="badge badge-blue">MP</span>`;
    else if (u.override && u.override.manualShopOverride === 'NONE') sc = `<span class="badge">Not assigned</span>`;
    if (u.shopBasis) sc += ` <span class="badge" title="${escapeHtml(describeShopBasis(u.shopBasis))}">≈ ${u.shopBasis.method === 'PROVINCE' ? 'province' : 'nearest'}</span>`;
    if (u.unmappedShopWarning) sc += ` <span class="badge badge-amber">Unknown:${escapeHtml(u.rawShop)}</span>`;
    if (u.override && (u.override.manualShopOverride || u.override.holdInYardIntercept || u.override.verifiedQuickFix || u.override.plannerNote || u.override.etaWindowOverride || u.override.poolOverride)) sc += ` <span class="badge badge-blue">Edited</span>`;
    const isConf = Boolean(u.override?.confirmedAddressed), flags = [];
    if (isConf) flags.push(committedBadge(u));
    if (u.shopTruckEligible) flags.push('<span class="badge badge-blue">Shop Truck OK</span>');
    if (esc.has(u.id)) flags.push('<span class="badge badge-red">Prev Shift ESCAPED</span>');
    if (u.isFraOverdue) flags.push('<span class="badge badge-red">FRA Overdue</span>');
    if (u.isNonFraOverdue) flags.push('<span class="badge">Non-FRA Overdue</span>');
    if (u.inspDaysRemaining !== null) flags.push(`<span class="badge ${u.inspDaysRemaining <= 7 ? 'badge-amber' : ''}">${u.inspType} due in ${u.inspDaysRemaining}d</span>`);
    if (u.isProtectedRoute) flags.push(`<span class="badge badge-amber">Protected (${escapeHtml(u.status)})</span>`);
    if (u.needsSapLongText) flags.push('<span class="badge badge-amber">Check SAP -MORE</span>');
    if (u.mergedNotificationCount > 1) flags.push(`<span class="badge badge-blue">${u.mergedNotificationCount} Notes Merged</span>`);
    let btns = `<div><button type="button" class="inline-act-btn ${isConf ? 'active-toggle' : ''}" data-inline-act="confirmaddressed" data-unit="${escapeHtml(u.id)}">${isConf ? '✓ Committed (Undo)' : '✓ Commit to Address'}</button></div>`;
    if (u.hasTruncatedText && ['SAFETY_WINTER_CAB', 'CAB_AMENITY_LIGHT', 'GENERAL_MECH'].includes(u.repairCategory)) btns += `<div><button type="button" class="inline-act-btn ${u.override?.verifiedQuickFix ? 'active-toggle' : ''}" data-inline-act="quickfix" data-unit="${escapeHtml(u.id)}">${u.override?.verifiedQuickFix ? '✓ SAP Verified (Undo)' : '✓ Confirm Quick Fix'}</button></div>`;
    if (u.tier === 'T2_AT_SHOP_OUTBOUND') {
      const held = Boolean(u.override && (u.override.holdInYardIntercept || (u.override.manualShopOverride && u.override.manualShopOverride === u.presDirectShop)));
      btns += `<div><button type="button" class="inline-act-btn ${held ? 'active-toggle' : ''}" data-inline-act="holdyard" data-unit="${escapeHtml(u.id)}">${held ? `✓ Held at ${escapeHtml(u.presDirectShop)} (Undo)` : `Hold at ${escapeHtml(u.presDirectShop)}`}</button></div>`;
    }
    return `<tr data-unit-id="${escapeHtml(u.id)}" class="${rc.join(' ')}"><td class="mono"><strong>${escapeHtml(u.id)}</strong><br><span class="row-edit-link">Edit ▸</span></td><td class="mono">${escapeHtml(u.locoType)}</td><td><span class="badge">${escapeHtml(shortTierLabel(u.tier))}</span></td><td>${sc}</td><td><span class="badge ${actionBadgeClass(u.action)}">${escapeHtml(humanActionLabel(u.action))}</span>${u.slotRank !== null ? `<div class="muted" style="font-size:11px;margin-top:2px;">Slot #${u.slotRank} (${u.slotPool === 'HEAVY_BAY' ? 'Heavy Bay' : 'Service Pit'}${u.poolOverride ? ' ✎' : ''})</div>` : ''}${u.transferNote ? `<div style="font-size:11px;margin-top:2px;color:var(--amber-ink);font-weight:600;">${escapeHtml(u.transferNote)}</div>` : ''}${btns}</td><td style="font-size:12px;">${escapeHtml(humanCategoryLabel(u.repairCategory))}${u.isLvvrDefect ? ' <span class="badge">LVVR</span>' : ''}</td><td class="num">${u.trailOnlyHours.toLocaleString()}h</td><td><div><strong>${escapeHtml(formatStationDisplay(u.canonPresent))}</strong> <span class="muted">(${u.hoursAtPresent}h)</span></div>${u.train ? `<div class="muted" style="font-size:11.5px;"><span class="mono">${escapeHtml(u.train)}</span> → <strong>${escapeHtml(formatStationDisplay(u.canonDest))}</strong></div>` : `<div class="muted" style="font-size:11.5px;">Sitting in Yard · Status ${escapeHtml(u.status)}</div>`}</td><td>${formatArrivalBadge(u)}</td><td class="defect-cell"><div>${escapeHtml(u.notification)}</div>${u.comments ? `<div class="muted" style="font-size:11.5px;margin-top:2px;">${escapeHtml(u.comments)}</div>` : ''}${u.override?.plannerNote ? `<div style="font-size:11.5px;margin-top:3px;color:var(--blue-ink);font-weight:600;">Shift Note: ${escapeHtml(u.override.plannerNote)}</div>` : ''}${flags.length ? `<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">${flags.join('')}</div>` : ''}</td></tr>`;
  }).join('');
}
export function resetAllExplorerFilters() {
  appState.activeKpiFilter = 'ALL'; appState.searchQuery = ''; appState.openMsDropdown = null;
  for (const k of MULTI_FILTER_KEYS) appState[k].clear();
  document.getElementById('searchInput').value = '';
  renderKpis(); renderShopOverviewStrip(); renderMultiSelectFilters(); renderTriageExplorer();
}
