/** View 2: Regional LRC Email Dispatch (day-first Outlook tables, presets, horizon / work-pool toggles, copy). */
import { appState } from './state.js';
import { SHOP_CODES, LRC_GROUPS, DAY_BUCKET_KEYS, LRC_POOL_KEYS, DAY_SHORT_LABELS, SECTION_SHORT_NAMES } from '../core/constants.js';
import { escapeHtml } from '../core/format.js';
import { isFullEmailScope, hasAtLeastOneDayAndSection, detectActivePreset, buildLrcEligibleIndex, buildLrcShopHtml, buildUnassignedNocExceptionsHtml, buildAllShopsCombinedHtml, lrcTabKeys, lrcTabKeyFor, lrcScopeShops, lrcGroupMailboxes, buildLrcGroupHtml } from '../core/lrcHtml.js';

export async function copyRichLrcHtml(btn) {
  if (btn.disabled) return;
  const c = document.getElementById('lrcHtmlContainer');
  let copied = false;
  try {
    if (navigator.clipboard && window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([c.innerHTML], { type: 'text/html' }), 'text/plain': new Blob([c.innerText], { type: 'text/plain' }) })]);
      copied = true;
    }
  } catch (_e) { copied = false; }
  if (!copied) {
    const sel = window.getSelection(), range = document.createRange();
    range.selectNodeContents(c); sel.removeAllRanges(); sel.addRange(range);
    try { copied = document.execCommand('copy'); } catch (_e2) { copied = false; }
    sel.removeAllRanges();
  }
  const o = btn.textContent;
  btn.textContent = copied ? `Copied HTML (${appState.configHash})` : 'Selected Table (Press Ctrl/Cmd+C)';
  btn.classList.add('btn-active-state');
  setTimeout(() => { btn.textContent = o; btn.classList.remove('btn-active-state'); }, 1800);
}
export function renderLrcGenerator() {
  const tabsEl = document.getElementById('lrcShopTabs'); if (!tabsEl) return;
  const cfg = appState.lrcEmailConfig, full = isFullEmailScope(cfg), idx = buildLrcEligibleIndex(appState.plannedUnits, appState.winterPriorityActive), un = idx.unassigned;
  if (appState.selectedLrcShop === 'UNASSIGNED_NOC' && !un.length) appState.selectedLrcShop = 'SYM';
  if (appState.selectedLrcShop !== 'ALL' && appState.selectedLrcShop !== 'UNASSIGNED_NOC') appState.selectedLrcShop = lrcTabKeyFor(appState.selectedLrcShop);
  const visUn = cfg.sections.SEC_C ? un.filter(u => cfg.days[u.dayBucket]).length : 0;
  tabsEl.innerHTML = lrcTabKeys().map(c => { const g = LRC_GROUPS[c], el = [].concat(...lrcScopeShops(c).map(s => idx.byShop[s])), v = el.filter(u => cfg.days[u.dayBucket] && cfg.sections[u.poolKey]).length, label = g ? g.shops.map(s => appState.shopConfigs[s].lrcMailbox).join(' + ') : appState.shopConfigs[c].lrcMailbox; return `<button type="button" class="lrc-shop-btn ${appState.selectedLrcShop === c ? 'active' : ''}" data-lrc-shop="${c}"${g ? ` title="${escapeHtml(g.name)}: one email for both shops"` : ''}>${escapeHtml(label)} (${full ? el.length : v + '/' + el.length})</button>`; }).join('') +
    (un.length ? `<button type="button" class="lrc-shop-btn ${appState.selectedLrcShop === 'UNASSIGNED_NOC' ? 'active' : ''}" data-lrc-shop="UNASSIGNED_NOC">NOC UNASSIGNED (${full ? un.length : visUn + '/' + un.length})</button>` : '') +
    `<button type="button" class="lrc-shop-btn ${appState.selectedLrcShop === 'ALL' ? 'active' : ''}" data-lrc-shop="ALL">ALL SHOPS COMBINED</button>`;
  const scopeUnits = appState.selectedLrcShop === 'UNASSIGNED_NOC' ? un : (appState.selectedLrcShop === 'ALL' ? un.concat(...SHOP_CODES.map(c => idx.byShop[c])) : [].concat(...lrcScopeShops(appState.selectedLrcShop).map(c => idx.byShop[c] || [])));
  const dc = { DAY_0: 0, DAY_1: 0, DAY_2: 0, DAY_3: 0, EXT_4P: 0 }, sc2 = { SEC_A: 0, SEC_B: 0, SEC_C: 0 };
  for (const u of scopeUnits) { if (cfg.sections[u.poolKey]) dc[u.dayBucket]++; if (cfg.days[u.dayBucket]) sc2[u.poolKey]++; }
  const activePreset = detectActivePreset(cfg.days);
  document.getElementById('lrcFilterBar').innerHTML = `<div class="lrc-filter-group"><span class="lrc-filter-label">Quick Presets:</span>${[['TODAY_0D', 'Today Only (0d)'], ['TODAY_TOMORROW', 'Today + Tomorrow (0–1d)'], ['ACTIVE_72H', 'Active 72h (0–3d)'], ['ALL_DAYS', 'All Days (Incl. 4d+)']].map(([k, l]) => `<button type="button" class="lrc-preset-btn ${activePreset === k ? 'active' : ''}" data-lrc-preset="${k}">${l}</button>`).join('')}</div><div class="lrc-filter-group"><span class="lrc-filter-label">Horizon:</span>${DAY_BUCKET_KEYS.map(k => `<label class="lrc-check-pill ${cfg.days[k] ? 'checked' : ''}"><input type="checkbox" data-lrc-day="${k}" ${cfg.days[k] ? 'checked' : ''}><span>${DAY_SHORT_LABELS[k]}</span><span class="lrc-check-count">${dc[k]}</span></label>`).join('')}</div><div class="lrc-filter-group"><span class="lrc-filter-label">Work Pools:</span>${LRC_POOL_KEYS.map(k => `<label class="lrc-check-pill ${cfg.sections[k] ? 'checked' : ''}"><input type="checkbox" data-lrc-sec="${k}" ${cfg.sections[k] ? 'checked' : ''}><span>${SECTION_SHORT_NAMES[k]}</span><span class="lrc-check-count">${sc2[k]}</span></label>`).join('')}${!full ? `<button type="button" class="lrc-reset-link" data-lrc-reset="1">Reset Email Toggles</button>` : ''}</div>`;
  const hasSel = hasAtLeastOneDayAndSection(cfg);
  const container = document.getElementById('lrcHtmlContainer'), copyMb = document.getElementById('copyMailboxBtn'), expBtn = document.getElementById('exportShopInstrCsvBtn'), copyRichBtn = document.getElementById('copyRichHtmlBtn');
  if (copyRichBtn) copyRichBtn.disabled = !hasSel;
  const dlRich = document.getElementById('downloadRichHtmlBtn'); if (dlRich) dlRich.disabled = !hasSel;
  if (expBtn) expBtn.disabled = !hasSel;
  let mb = '';
  if (appState.selectedLrcShop === 'ALL') { mb = SHOP_CODES.map(c => appState.shopConfigs[c].lrcMailbox).join('; '); const n = SHOP_CODES.length; document.getElementById('lrcHeaderTitle').textContent = `All ${n} Regional LRC Mailboxes Combined`; copyMb.textContent = `Copy All ${n} "To:" Mailboxes`; expBtn.textContent = `Export All ${n} Shops (.csv)`; container.innerHTML = buildAllShopsCombinedHtml(appState); }
  else if (appState.selectedLrcShop === 'UNASSIGNED_NOC') { mb = 'NOC-MP-DESK'; document.getElementById('lrcHeaderTitle').textContent = 'NOC / MP Network Exceptions'; copyMb.textContent = 'Copy NOC Desk Tag'; expBtn.textContent = 'Export NOC Exceptions (.csv)'; container.innerHTML = buildUnassignedNocExceptionsHtml(un, appState); }
  else if (LRC_GROUPS[appState.selectedLrcShop]) { const k = appState.selectedLrcShop, g = LRC_GROUPS[k]; mb = lrcGroupMailboxes(k, appState); document.getElementById('lrcHeaderTitle').textContent = `To: ${mb} — ${g.name} (${g.label})`; copyMb.textContent = `Copy "To:" (${mb})`; expBtn.textContent = `Export ${g.label} Instructions (.csv)`; container.innerHTML = buildLrcGroupHtml(k, appState, appState.plannedUnits, appState.shopStats, idx.byShop); }
  else { const sc = appState.shopConfigs[appState.selectedLrcShop]; mb = sc.lrcMailbox; document.getElementById('lrcHeaderTitle').textContent = `To: ${sc.lrcMailbox} — ${sc.name} (${sc.code})`; copyMb.textContent = `Copy "To:" (${sc.lrcMailbox})`; expBtn.textContent = `Export ${sc.code} Instructions (.csv)`; container.innerHTML = buildLrcShopHtml(appState.selectedLrcShop, appState, appState.plannedUnits, appState.shopStats, idx.byShop[appState.selectedLrcShop]); }
  copyMb.onclick = async () => { let ok = false; try { await navigator.clipboard.writeText(mb); ok = true; } catch (_e) {} const p = copyMb.textContent; copyMb.textContent = ok ? `Copied: ${mb}` : mb; copyMb.classList.add('btn-active-state'); setTimeout(() => { copyMb.textContent = p; copyMb.classList.remove('btn-active-state'); }, 1500); };
}
export function applyPresetToDays(k) { const d = appState.lrcEmailConfig.days; d.DAY_0 = true; d.DAY_1 = k !== 'TODAY_0D'; d.DAY_2 = k === 'ACTIVE_72H' || k === 'ALL_DAYS'; d.DAY_3 = k === 'ACTIVE_72H' || k === 'ALL_DAYS'; d.EXT_4P = k === 'ALL_DAYS'; }
