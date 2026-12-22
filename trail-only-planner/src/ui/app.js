/**
 * Composition root: the recompute / render cycle, report loading, view switching and every event
 * handler of the planner, as in the original single file; plus saving, sharing and the
 * accountability log (sharedState.js, identity.js, accountabilityView.js).
 */
import { appState } from './state.js';
import { MULTI_FILTER_DEFS, MULTI_FILTER_KEYS, LEGACY_NETWORK } from '../core/constants.js';
import { IngestEngine } from '../core/ingest.js';
import { Canonicalizer } from '../core/canonicalize.js';
import { TriageAllocator, isLrcShopEligible } from '../core/allocate.js';
import { StateVault } from '../core/vault.js';
import { ComplianceEngine } from '../core/compliance.js';
import { NoteDiffEngine } from '../core/noteDiff.js';
import { commitmentIndex } from '../core/shared.js';
import { snapshotCommitments, scoreCommitments, addCheck } from '../core/commitCheck.js';
import { runSelfTests } from '../core/selfTests.js';
import { formatLrcVectorCell, buildLrcShopHtml, buildUnassignedNocExceptionsHtml, buildAllShopsCombinedHtml } from '../core/lrcHtml.js';
import { buildPlannedCsvString, buildComplianceAuditCsvString, buildShopInstructionsCsvString, buildShopTruckCsvString, buildCompareDiffCsvString, richHtmlDocument } from '../core/exports.js';
import { showError, clearError, renderOutdatedFileWarning } from './banners.js';
import { renderKpis, renderShopOverviewStrip, renderCapacityTable } from './dashboard.js';
import { renderMultiSelectFilters, renderTriageExplorer, resetAllExplorerFilters } from './triage.js';
import { renderComplianceAuditor } from './complianceView.js';
import { renderShopTruckView } from './shopTruckView.js';
import { recomputeNoteDiff, loadCompareFile, useActiveReportForCompare, renderCompareTableRows, renderCompareView, autoCompare, useDefaultCompare } from './compareView.js';
import { openInspector, closeInspector, renderInspector, updateSelectedOverride } from './inspector.js';
import { copyRichLrcHtml, renderLrcGenerator, applyPresetToDays } from './lrcView.js';
import { triggerBlobDownload, openPortableModal, applyJsonFromModal } from './modal.js';
import { renderSelfTestsDrawer } from './selfTestDrawer.js';
import { renderAccountability } from './accountabilityView.js';
import { renderShopCalls, callsToday } from './shopCallView.js';
import { markCall, lockCommitments, trimCalls, buildLockCsvString, lockMailboxes, buildCommitmentEml, buildBreakdownHtml, buildBreakdownCsvString, callKeys, callShops } from '../core/shopCalls.js';
import { loadPlan } from './persist.js';
import { initIdentity, plannerName } from './identity.js';
import { renderMapView, showMapTab } from './mapView.js';
import { downloadOfflineCopy } from './offlineCopy.js';
import { openSyncHistory } from './syncHistory.js';
import { initSync, noteChange, flushNow, pollNow, syncNow, pendingCount, resetLogged, sync, syncLabel, revertAll, copyAge } from './sharedState.js';

/** Put "committed by / at" from the accountability log on each committed unit (u.commitment). */
function annotateCommitments() {
  appState.commitments = commitmentIndex(appState.log);
  for (const u of appState.plannedUnits) {
    const c = u.override && u.override.confirmedAddressed === true ? appState.commitments.get(u.id) : null;
    if (c) u.commitment = c;
  }
}

function renderSync() {
  const el = document.getElementById('syncBadge');
  if (!el) return;
  const s = syncLabel();
  el.textContent = s.text;
  el.className = 'sync-badge' + (s.cls ? ' ' + s.cls : '');
  el.title = sync.error ? `Last error: ${sync.error}` : s.hint ? s.hint : (sync.hosted ? 'Commitments, notes, overrides, pit caps and the loaded report are shared with every planner on this site when you press Sync.' : 'Opened from disk: changes are saved in this browser only.');
  if (!sync.hosted) return;
  // hosted: the shared store is only written / read when the planner presses Sync (keeps Workers KV use low)
  let btn = document.getElementById('syncBtn');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'syncBtn'; btn.className = 'btn btn-dark sync-btn';
    btn.title = 'Send your changes to the other planners and bring in theirs';
    btn.addEventListener('click', () => syncNow());
    el.insertAdjacentElement('afterend', btn);
    const rev = document.createElement('button');
    rev.type = 'button'; rev.id = 'revertBtn'; rev.className = 'btn btn-dark revert-btn';
    rev.title = 'Discard the changes made in this window since the last Sync';
    rev.textContent = '↺ Revert';
    rev.addEventListener('click', () => {
      const k = pendingCount();
      if (!k || !window.confirm(`Discard ${k} unsynced change${k === 1 ? '' : 's'} made in this window and go back to the last synced plan? This cannot be undone.`)) return;
      revertAll();
    });
    btn.insertAdjacentElement('afterend', rev);
    const hist = document.createElement('button');
    hist.type = 'button'; hist.id = 'syncHistoryBtn'; hist.className = 'btn btn-dark';
    hist.title = 'Roll the shared plan back to one of the last 10 syncs';
    hist.textContent = '⟲ History';
    hist.addEventListener('click', () => openSyncHistory());
    rev.insertAdjacentElement('afterend', hist);
  }
  const n = pendingCount();
  const rev = document.getElementById('revertBtn');
  if (rev) rev.disabled = !n || sync.status === 'saving';
  btn.textContent = sync.status === 'saving' ? 'Syncing…' : (n ? `⇅ Sync (${n})` : '⇅ Sync');
  btn.disabled = sync.status === 'saving';
  btn.classList.toggle('sync-pending', n > 0);
}

/**
 * Next-day commitment check: loadFromBuffer snapshots the commitments of the outgoing report; once the
 * new report is allocated, each one is scored closed / at shop / missed and kept in commitmentChecks.
 */
function runPendingCommitCheck() {
  const snap = appState.pendingCommitSnapshot;
  if (!snap) return;
  appState.pendingCommitSnapshot = null;
  const rec = scoreCommitments(snap, { units: appState.plannedUnits, shopConfigs: appState.shopConfigs, anchorDate: appState.anchorDate, fileName: appState.fileName, by: plannerName() || 'unknown', at: new Date().toISOString() });
  appState.commitmentChecks = addCheck(appState.commitmentChecks, rec);
  appState.accountabilityCheck = 'LATEST';
}

export function recomputeAll(opts = {}) {
  const t0 = performance.now();
  appState.configHash = StateVault.computeConfigHash(appState);
  const alloc = TriageAllocator.allocate(Canonicalizer.canonicalizeAndDedup(appState.rawRows, appState.anchorDate), appState);
  appState.plannedUnits = alloc.units; appState.shopStats = alloc.shopStats;
  annotateCommitments();
  runPendingCommitCheck();
  if (appState.previousPlan) {
    appState.auditDateDelta = Canonicalizer.computeAuditDateDelta(appState.anchorDate, appState.previousPlan.anchorDate);
    appState.complianceAuditResult = ComplianceEngine.auditCompliance(appState.previousPlan, appState.plannedUnits, appState.shopConfigs);
  } else { appState.auditDateDelta = null; appState.complianceAuditResult = null; }
  if (autoCompare()) renderCompareView();
  appState.lastRecomputeMs = performance.now() - t0;
  renderAll();
  if (!opts.fromSync) noteChange();
}
export function renderAll() {
  document.getElementById('anchorDateInput').value = appState.anchorDate;
  document.getElementById('winterPriorityToggle').checked = appState.winterPriorityActive;
  document.getElementById('configHashBadge').textContent = appState.configHash;
  document.getElementById('recomputePerfBadge').textContent = appState.lastRecomputeMs.toFixed(1) + ' ms';
  document.getElementById('activeDatasetLabel').textContent = `${appState.fileName} (${appState.rawRows.length} rows)`;
  renderOutdatedFileWarning(); renderKpis(); renderShopOverviewStrip(); renderCapacityTable();
  renderMultiSelectFilters(); renderTriageExplorer(); renderComplianceAuditor(); renderShopTruckView();
  renderLrcGenerator(); if (appState.selectedUnitId) renderInspector(appState.selectedUnitId);
  renderAccountability(); renderShopCalls(); renderSync(); if (!LEGACY_NETWORK) renderMapView();
}

export async function loadFromBuffer(buf, fn, opts = {}) {
  clearError();
  try {
    const p = await IngestEngine.ingestBuffer(buf), inf = Canonicalizer.parseAnchorFromFilename(fn);
    if (inf && appState.plannedUnits.length) {
      const d = Canonicalizer.computeAuditDateDelta(inf, appState.anchorDate);
      if (d.valid && d.deltaDays >= 1) {
        if (!appState.previousPlan) appState.previousPlan = StateVault.exportBundle(appState);
        // keep the outgoing report: Compare 2 Reports shows it against the new one by default
        appState.previousReport = { fileName: appState.fileName, anchorDate: appState.anchorDate, rows: appState.rawRows };
        appState.compareManual = false;
        // a later day's report: check the commitments made on this one (once per report date)
        const done = appState.commitmentChecks[inf];
        if (!done || done.fromDate !== appState.anchorDate) {
          // the list locked in after the shop calls, when there is one; otherwise the commitments in force
          const lock = appState.shopCalls[appState.anchorDate] && appState.shopCalls[appState.anchorDate].lock;
          appState.pendingCommitSnapshot = lock ? { fromDate: appState.anchorDate, fromFile: lock.fileName || appState.fileName, items: lock.items, locked: true }
            : snapshotCommitments({ units: appState.plannedUnits, commitments: appState.commitments, anchorDate: appState.anchorDate, fileName: appState.fileName });
        }
      }
    }
    appState.rawRows = p.rows; appState.fileName = fn; if (inf) appState.anchorDate = inf;
    appState.outdatedStatus = Canonicalizer.checkOutdatedReport(fn, p.rows); appState.outdatedDismissed = false; recomputeAll({ fromSync: Boolean(opts.silent) });
  } catch (err) { showError(err.message || String(err)); }
}
export async function loadBuiltinSample(opts) { clearError(); const embeddedRaw = appState.sample; if (!embeddedRaw?.xlsxBase64) return showError('Sample unavailable.'); await loadFromBuffer(IngestEngine.base64ToArrayBuffer(embeddedRaw.xlsxBase64), embeddedRaw.fileName || 'Trail Only Preformatted Report-Dec 02 2026-1243.xlsx', opts); }

export function switchMainView(v) {
  if (!LEGACY_NETWORK && RETIRED_VIEWS.has(v)) v = 'explorer';   // tabs Tim retired (see retireOldTabs)
  appState.activeView = v;
  document.querySelectorAll('.view-tab').forEach(t => { const a = t.getAttribute('data-view') === v; t.classList.toggle('active', a); t.setAttribute('aria-selected', a ? 'true' : 'false'); });
  ['calls', 'explorer', 'lrc', 'compliance', 'shoptruck', 'compare', 'accountability', 'map'].forEach(id => { const el = document.getElementById(id === 'shoptruck' ? 'shopTruckView' : id + 'View'); if (el) el.style.display = v === id ? 'block' : 'none'; });
  if (v === 'calls') renderShopCalls();
  if (v === 'map') showMapTab();
  if (v === 'lrc') renderLrcGenerator(); if (v === 'compliance') renderComplianceAuditor(); if (v === 'shoptruck') renderShopTruckView(); if (v === 'compare') renderCompareView(); if (v === 'accountability') renderAccountability();
}

/** Toggle "Committed to Address" on one unit (inline buttons in every view). */
function toggleCommit(uid) {
  const cur = Object.assign({}, appState.unitOverrides[uid] || {});
  cur.confirmedAddressed = !cur.confirmedAddressed;
  appState.unitOverrides[uid] = cur; appState.unitOverrides = StateVault.cleanOverrides(appState.unitOverrides); recomputeAll();
}

function wireAccountability() {
  document.getElementById('accountabilityPersonFilter').addEventListener('change', (e) => { appState.accountabilityPerson = e.target.value; renderAccountability(); });
  document.getElementById('accLogSearch').addEventListener('input', (e) => { appState.accountabilityLogQuery = e.target.value; renderAccountability(); });
  document.getElementById('accCheckSelect').addEventListener('change', (e) => { appState.accountabilityCheck = e.target.value; renderAccountability(); });
  document.getElementById('exportCheckCsvBtn').addEventListener('click', () => { openPortableModal('check_csv'); triggerBlobDownload(`trail-only-next-day-check-${appState.anchorDate}-${appState.configHash.slice(1)}.csv`, document.getElementById('portableTextarea').value, 'text/csv;charset=utf-8'); });
  document.getElementById('exportAccountabilityCsvBtn').addEventListener('click', () => { openPortableModal('accountability_csv'); triggerBlobDownload(`trail-only-accountability-${appState.anchorDate}-${appState.configHash.slice(1)}.csv`, document.getElementById('portableTextarea').value, 'text/csv;charset=utf-8'); });
  const view = document.getElementById('accountabilityView');
  view.addEventListener('click', (e) => {
    const c = e.target.closest('button[data-inline-act="confirmaddressed"]');
    if (c) { e.stopPropagation(); toggleCommit(c.getAttribute('data-unit')); return; }
    const r = e.target.closest('button[data-acc-release]');
    if (r) { e.stopPropagation(); toggleCommit(r.getAttribute('data-acc-release')); return; }
    const a = e.target.closest('a[data-unit-link]');
    if (a) { e.preventDefault(); const id = a.getAttribute('data-unit-link'); if (appState.plannedUnits.some((x) => x.id === id)) openInspector(id); return; }
    const tr = e.target.closest('tr[data-unit-id]');
    if (tr) openInspector(tr.getAttribute('data-unit-id'));
  });
}

/**
 * Hosted: a report loaded onto an old copy of the shared plan (a window left open overnight) would start Compare
 * and the next-day check from the report this window had, not the one the site has now. Offer a Sync first.
 */
const STALE_COPY_MS = 4 * 3600e3;
async function freshBeforeReport() {
  const age = copyAge();
  if (age < STALE_COPY_MS) return;
  const since = age === Infinity ? 'did not load when this page opened' : `was last read ${Math.round(age / 3600e3)} h ago`;
  if (window.confirm(`This window's copy of the shared plan ${since}. Another planner may have loaded a newer report since.\n\nOK: Sync first, then load this report (recommended).\nCancel: load it now.`)) await syncNow();
}

function wireEvents() {
  const dz = document.getElementById('fileDropzone'), fi = document.getElementById('reportFileInput');
  dz.addEventListener('click', () => fi.click());
  dz.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fi.click(); } });
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag-over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
  dz.addEventListener('drop', async e => { e.preventDefault(); dz.classList.remove('drag-over'); const f = e.dataTransfer?.files?.[0]; if (!f) return; if (/\.json$/i.test(f.name)) { try { appState.previousPlan = StateVault.validateAndParseBundle(await f.text(), true, appState.anchorDate); recomputeAll(); switchMainView('compliance'); } catch (err) { showError(err.message); } } else { await freshBeforeReport(); await loadFromBuffer(await f.arrayBuffer(), f.name); } });
  fi.addEventListener('change', async () => { const f = fi.files?.[0]; if (f) { await freshBeforeReport(); await loadFromBuffer(await f.arrayBuffer(), f.name); fi.value = ''; } });
  document.getElementById('loadBuiltinSampleBtn').addEventListener('click', loadBuiltinSample);
  document.getElementById('dismissErrorBtn').addEventListener('click', clearError);
  document.getElementById('dismissOutdatedBtn').addEventListener('click', () => { appState.outdatedDismissed = true; renderOutdatedFileWarning(); });
  document.getElementById('anchorDateInput').addEventListener('change', e => { if (Canonicalizer.parseEpochDay(e.target.value) !== null) { appState.anchorDate = e.target.value; clearError(); recomputeAll(); } else { e.target.value = appState.anchorDate; showError('Invalid Anchor Date.'); } });
  document.getElementById('winterPriorityToggle').addEventListener('change', e => { appState.winterPriorityActive = e.target.checked; recomputeAll(); });
  const cd = document.getElementById('capacityDrawer');
  document.getElementById('toggleCapacityBtn').addEventListener('click', () => cd.classList.toggle('open'));
  document.getElementById('closeCapacityBtn').addEventListener('click', () => cd.classList.remove('open'));
  document.getElementById('resetShopMatrixBtn').addEventListener('click', () => { appState.shopConfigs = StateVault.cloneFactoryShops(); recomputeAll(); });
  document.getElementById('capacityTableBody').addEventListener('click', e => { const b = e.target.closest('button[data-step]'); if (!b) return; const sc = appState.shopConfigs[b.getAttribute('data-shop')], f = b.getAttribute('data-field'); sc[f] = Math.max(0, Math.min(999, sc[f] + parseInt(b.getAttribute('data-step'), 10))); recomputeAll(); });
  document.getElementById('capacityTableBody').addEventListener('change', e => { const t = e.target, s = t.getAttribute('data-shop'); if (!s) return; const nf = t.getAttribute('data-num'), bf = t.getAttribute('data-bool'); if (nf) { const p = parseInt(t.value, 10); appState.shopConfigs[s][nf] = Number.isFinite(p) ? Math.max(0, Math.min(999, p)) : 0; recomputeAll(); } else if (bf) { appState.shopConfigs[s][bf] = t.checked; recomputeAll(); } });
  document.getElementById('resetBaselineBtn').addEventListener('click', () => { appState.shopConfigs = StateVault.cloneFactoryShops(); appState.unitOverrides = {}; appState.lrcEmailConfig = StateVault.cloneDefaultLrcEmailConfig(); appState.winterPriorityActive = true; const inf = Canonicalizer.parseAnchorFromFilename(appState.fileName); if (inf) appState.anchorDate = inf; clearError(); recomputeAll(); });
  const oldCard = document.getElementById('kpiOldNotesCard'), oldDays = document.getElementById('kpiOldDays');
  if (oldCard) oldCard.addEventListener('keydown', (ev) => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target === oldCard) { ev.preventDefault(); oldCard.click(); } });
  if (oldDays) oldDays.addEventListener('change', () => { const v = Math.round(Number(oldDays.value)); if (!(v >= 1 && v <= 999)) { oldDays.value = String(appState.oldNoteDays); return; } appState.oldNoteDays = v; try { localStorage.setItem('trail-planner.old-note-days.v1', String(v)); } catch { /* private mode */ } renderKpis(); renderTriageExplorer(); });
  document.getElementById('runSelfTestsBtn').addEventListener('click', renderSelfTestsDrawer);
  document.getElementById('rerunTestsBtn').addEventListener('click', renderSelfTestsDrawer);
  document.getElementById('closeSelfTestBtn').addEventListener('click', () => document.getElementById('selfTestDrawer').classList.remove('open'));
  document.querySelectorAll('.kpi-card').forEach(c => c.addEventListener('click', (ev) => {
    if (ev.target.closest('.kpi-days')) return;   // the days box on the Old Defect Notes card
    const k = c.getAttribute('data-kpi');
    if (k === 'COMPLIANCE') { if (!appState.previousPlan) { switchMainView('compliance'); openPortableModal('prev_json'); return; } if (appState.activeView === 'compliance') { appState.complianceStatusFilter = appState.complianceStatusFilter === 'ESCAPED' ? 'ALL' : 'ESCAPED'; renderComplianceAuditor(); return; } if (appState.complianceAuditResult?.escaped > 0) { appState.activeKpiFilter = appState.activeKpiFilter === 'COMPLIANCE' ? 'ALL' : 'COMPLIANCE'; switchMainView('explorer'); renderKpis(); renderTriageExplorer(); } else switchMainView('compliance'); return; }
    appState.activeKpiFilter = (appState.activeKpiFilter === k && k !== 'ALL') ? 'ALL' : k; if (appState.activeView !== 'explorer') switchMainView('explorer'); renderKpis(); renderTriageExplorer();
  }));
  document.querySelectorAll('.view-tab').forEach(t => t.addEventListener('click', () => switchMainView(t.getAttribute('data-view'))));
  wireShopCalls();
  document.getElementById('searchInput').addEventListener('input', e => { appState.searchQuery = e.target.value; renderTriageExplorer(); });
  const fb = document.getElementById('explorerFilterBar');
  fb.addEventListener('click', e => {
    const tg = e.target.closest('button[data-ms-toggle]'); if (tg) { e.stopPropagation(); const k = tg.getAttribute('data-ms-toggle'); appState.openMsDropdown = appState.openMsDropdown === k ? null : k; renderMultiSelectFilters(); return; }
    const al = e.target.closest('button[data-ms-all]'); if (al) { e.stopPropagation(); const k = al.getAttribute('data-ms-all'); for (const o of MULTI_FILTER_DEFS[k].options) appState[k].add(o.value); renderMultiSelectFilters(); if (k === 'shopFilter') renderShopOverviewStrip(); renderTriageExplorer(); return; }
    const cl = e.target.closest('button[data-ms-clear]'); if (cl) { e.stopPropagation(); const k = cl.getAttribute('data-ms-clear'); appState[k].clear(); renderMultiSelectFilters(); if (k === 'shopFilter') renderShopOverviewStrip(); renderTriageExplorer(); }
  });
  fb.addEventListener('change', e => {
    const cb = e.target.closest('input[type="checkbox"][data-ms-key]'); if (!cb) return;
    const k = cb.getAttribute('data-ms-key'), v = cb.getAttribute('data-ms-val');
    if (cb.checked) appState[k].add(v); else appState[k].delete(v);
    renderMultiSelectFilters(); if (k === 'shopFilter') renderShopOverviewStrip(); renderTriageExplorer();
  });
  document.addEventListener('click', e => { if (appState.openMsDropdown && !e.target.closest('.ms-dropdown')) { appState.openMsDropdown = null; renderMultiSelectFilters(); } });
  document.getElementById('clearFiltersBtn').addEventListener('click', resetAllExplorerFilters);
  document.getElementById('quickResetViewBtn').addEventListener('click', resetAllExplorerFilters);
  document.getElementById('stripOpenCapBtn').addEventListener('click', () => { cd.classList.add('open'); cd.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
  document.getElementById('shopOverviewGrid').addEventListener('click', e => {
    const b = e.target.closest('button[data-strip-shop]'); if (!b) return; const c = b.getAttribute('data-strip-shop');
    if (appState.shopFilter.has(c)) appState.shopFilter.delete(c); else appState.shopFilter.add(c);
    if (appState.activeView !== 'explorer') switchMainView('explorer'); renderShopOverviewStrip(); renderMultiSelectFilters(); renderTriageExplorer();
  });
  document.querySelectorAll('#triageTable th.sortable').forEach(th => th.addEventListener('click', () => { const k = th.getAttribute('data-sort'); if (appState.sortKey === k) appState.sortAsc = !appState.sortAsc; else { appState.sortKey = k; appState.sortAsc = k !== 'trailOnlyHours'; } renderTriageExplorer(); }));
  document.getElementById('triageTableBody').addEventListener('click', e => {
    const b = e.target.closest('button[data-inline-act]');
    if (b) { e.stopPropagation(); const act = b.getAttribute('data-inline-act'), uid = b.getAttribute('data-unit'), uo = appState.plannedUnits.find(x => x.id === uid), cur = Object.assign({}, appState.unitOverrides[uid] || {}); if (act === 'confirmaddressed') cur.confirmedAddressed = !cur.confirmedAddressed; else if (act === 'quickfix') cur.verifiedQuickFix = !cur.verifiedQuickFix; else if (act === 'holdyard') { const h = Boolean(cur.holdInYardIntercept || (cur.manualShopOverride && uo && cur.manualShopOverride === uo.presDirectShop)); delete cur.manualShopOverride; cur.holdInYardIntercept = !h; } appState.unitOverrides[uid] = cur; appState.unitOverrides = StateVault.cleanOverrides(appState.unitOverrides); recomputeAll(); return; }
    const tr = e.target.closest('tr[data-unit-id]'); if (tr) openInspector(tr.getAttribute('data-unit-id'));
  });
  document.getElementById('closeInspectorBtn').addEventListener('click', closeInspector);
  document.getElementById('inspectorBackdrop').addEventListener('click', closeInspector);
  document.getElementById('ovConfirmedAddressed').addEventListener('change', e => updateSelectedOverride(o => { o.confirmedAddressed = e.target.checked; }));
  document.getElementById('ovVerifiedQuickFix').addEventListener('change', e => updateSelectedOverride(o => { o.verifiedQuickFix = e.target.checked; }));
  document.getElementById('ovHoldIntercept').addEventListener('change', e => updateSelectedOverride(o => { delete o.manualShopOverride; o.holdInYardIntercept = e.target.checked; }));
  document.getElementById('ovManualShop').addEventListener('change', e => updateSelectedOverride(o => { o.manualShopOverride = e.target.value || undefined; if (e.target.value) o.holdInYardIntercept = false; }));
  let nt = null;
  const poolSel = document.getElementById('ovPool');
  if (poolSel) poolSel.addEventListener('change', e => updateSelectedOverride(o => { o.poolOverride = e.target.value || undefined; }));
  const etaSel = document.getElementById('ovEtaWindow');
  if (etaSel) etaSel.addEventListener('change', e => updateSelectedOverride(o => { o.etaWindowOverride = e.target.value || undefined; }));
  document.getElementById('ovPlannerNote').addEventListener('input', e => { const v = e.target.value; if (nt) clearTimeout(nt); nt = setTimeout(() => { nt = null; updateSelectedOverride(o => { o.plannerNote = v; }); }, 150); });
  document.getElementById('ovPlannerNote').addEventListener('change', e => { if (nt) { clearTimeout(nt); nt = null; } updateSelectedOverride(o => { o.plannerNote = e.target.value; }); });
  document.getElementById('clearUnitOverrideBtn').addEventListener('click', () => { if (!appState.selectedUnitId) return; delete appState.unitOverrides[appState.selectedUnitId]; recomputeAll(); });
  document.getElementById('lrcShopTabs').addEventListener('click', e => { const b = e.target.closest('button[data-lrc-shop]'); if (b) { appState.selectedLrcShop = b.getAttribute('data-lrc-shop'); renderLrcGenerator(); } });
  document.getElementById('lrcFilterBar').addEventListener('click', e => { const p = e.target.closest('button[data-lrc-preset]'); if (p) { applyPresetToDays(p.getAttribute('data-lrc-preset')); renderLrcGenerator(); return; } if (e.target.closest('button[data-lrc-reset]')) { appState.lrcEmailConfig = StateVault.cloneDefaultLrcEmailConfig(); renderLrcGenerator(); } });
  document.getElementById('lrcFilterBar').addEventListener('change', e => { const d = e.target.getAttribute('data-lrc-day'), s = e.target.getAttribute('data-lrc-sec'); if (d) { appState.lrcEmailConfig.days[d] = Boolean(e.target.checked); renderLrcGenerator(); } else if (s) { appState.lrcEmailConfig.sections[s] = Boolean(e.target.checked); renderLrcGenerator(); } });
  document.getElementById('copyRichHtmlBtn').addEventListener('click', e => copyRichLrcHtml(e.currentTarget));
  const lrcDl = document.getElementById('downloadRichHtmlBtn');
  if (lrcDl) lrcDl.addEventListener('click', () => { if (lrcDl.disabled) return; const scope = String(appState.selectedLrcShop || 'lrc').toLowerCase(); triggerBlobDownload(`lrc-${scope}-${appState.anchorDate}.html`, richHtmlDocument(document.getElementById('lrcHeaderTitle').textContent, document.getElementById('lrcHtmlContainer').innerHTML), 'text/html;charset=utf-8'); });
  document.getElementById('exportShopInstrCsvBtn').addEventListener('click', () => { const b = buildShopInstructionsCsvString(appState, appState.selectedLrcShop); triggerBlobDownload(`shop-instructions-${String(b.scope).toLowerCase()}-${appState.anchorDate}-${appState.configHash.slice(1)}.csv`, b.csv, 'text/csv;charset=utf-8'); openPortableModal('shop_csv'); });
  document.getElementById('auditPrevPlanTopBtn').addEventListener('click', () => openPortableModal('prev_json'));
  document.getElementById('loadPrevPlanBtn').addEventListener('click', () => openPortableModal('prev_json'));
  document.getElementById('complianceStatusFilter').addEventListener('change', e => { appState.complianceStatusFilter = e.target.value; renderComplianceAuditor(); });
  document.getElementById('stageCurrentAsPrevBtn').addEventListener('click', () => { appState.previousPlan = StateVault.exportBundle(appState); recomputeAll(); });
  document.getElementById('exportAuditCsvBtn').addEventListener('click', () => { if (!appState.complianceAuditResult) return; triggerBlobDownload(`trail-only-compliance-audit-${appState.anchorDate}-${appState.configHash.slice(1)}.csv`, buildComplianceAuditCsvString(appState), 'text/csv;charset=utf-8'); openPortableModal('audit_csv'); });
  document.getElementById('clearPrevPlanBtn').addEventListener('click', () => { appState.previousPlan = null; appState.complianceAuditResult = null; appState.auditDateDelta = null; recomputeAll(); });
  document.getElementById('complianceTableBody').addEventListener('click', e => { const tr = e.target.closest('tr[data-audit-unit]'); if (tr && appState.plannedUnits.some(x => x.id === tr.getAttribute('data-audit-unit'))) openInspector(tr.getAttribute('data-audit-unit')); });
  document.getElementById('shopTruckReadinessFilter').addEventListener('change', e => { appState.shopTruckReadinessFilter = e.target.value; renderShopTruckView(); });
  document.getElementById('shopTruckRegionFilter').addEventListener('change', e => { appState.shopTruckRegionFilter = e.target.value; renderShopTruckView(); });
  document.getElementById('exportShopTruckCsvBtn').addEventListener('click', () => { const b = buildShopTruckCsvString(appState); triggerBlobDownload(`linepoint-shop-truck-${appState.anchorDate}-${appState.configHash.slice(1)}.csv`, b.csv, 'text/csv;charset=utf-8'); openPortableModal('shoptruck_csv'); });
  document.getElementById('shopTruckTableBody').addEventListener('click', e => { const b = e.target.closest('button[data-inline-act="confirmaddressed"]'); if (b) { e.stopPropagation(); const u = b.getAttribute('data-unit'), cur = Object.assign({}, appState.unitOverrides[u] || {}); cur.confirmedAddressed = !cur.confirmedAddressed; appState.unitOverrides[u] = cur; appState.unitOverrides = StateVault.cleanOverrides(appState.unitOverrides); recomputeAll(); return; } const tr = e.target.closest('tr[data-unit-id]'); if (tr) openInspector(tr.getAttribute('data-unit-id')); });
  const bindCmp = (slot, dId, iId) => { const d = document.getElementById(dId), inp = document.getElementById(iId); d.addEventListener('click', () => inp.click()); d.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); inp.click(); } }); d.addEventListener('dragover', e => { e.preventDefault(); d.classList.add('drag-over'); }); d.addEventListener('dragleave', () => d.classList.remove('drag-over')); d.addEventListener('drop', async e => { e.preventDefault(); d.classList.remove('drag-over'); const f = e.dataTransfer?.files?.[0]; if (f) await loadCompareFile(slot, await f.arrayBuffer(), f.name); }); inp.addEventListener('change', async () => { const f = inp.files?.[0]; if (f) { await loadCompareFile(slot, await f.arrayBuffer(), f.name); inp.value = ''; } }); };
  bindCmp('A', 'compareDropA', 'compareFileInputA'); bindCmp('B', 'compareDropB', 'compareFileInputB');
  document.getElementById('useActiveAsABtn').addEventListener('click', () => useActiveReportForCompare('A'));
  document.getElementById('useActiveAsBBtn').addEventListener('click', () => useActiveReportForCompare('B'));
  document.getElementById('compareDefaultBtn').addEventListener('click', useDefaultCompare);
  document.getElementById('swapCompareFilesBtn').addEventListener('click', () => { appState.compareManual = true; const t = appState.compareFileA; appState.compareFileA = appState.compareFileB; appState.compareFileB = t; recomputeNoteDiff(); });
  document.getElementById('clearCompareFilesBtn').addEventListener('click', () => { appState.compareManual = true; appState.compareFileA = null; appState.compareFileB = null; appState.noteDiffResult = null; renderCompareView(); });
  document.getElementById('compareSearchInput').addEventListener('input', e => { appState.compareSearchQuery = e.target.value; if (appState.noteDiffResult) renderCompareTableRows(appState.noteDiffResult); });
  document.getElementById('compareStatusFilter').addEventListener('change', e => { appState.compareFilterStatus = e.target.value; if (appState.noteDiffResult) renderCompareTableRows(appState.noteDiffResult); });
  document.getElementById('exportCompareCsvBtn').addEventListener('click', () => { if (!appState.noteDiffResult) return; const b = buildCompareDiffCsvString(appState); triggerBlobDownload(`trail-only-note-diff-${appState.anchorDate}-${appState.configHash.slice(1)}.csv`, b.csv, 'text/csv;charset=utf-8'); openPortableModal('compare_csv'); });
  document.getElementById('compareTableBody').addEventListener('click', e => { const tr = e.target.closest('tr[data-compare-unit]'); if (tr && appState.plannedUnits.some(x => x.id === tr.getAttribute('data-compare-unit'))) openInspector(tr.getAttribute('data-compare-unit')); });
  document.getElementById('openStateModalBtn').addEventListener('click', () => openPortableModal('json'));
  document.getElementById('offlineCopyBtn')?.addEventListener('click', (e) => downloadOfflineCopy(e.currentTarget));
  document.getElementById('exportCsvBtn').addEventListener('click', () => { triggerBlobDownload(`trail-only-plan-${appState.anchorDate}-${appState.configHash.slice(1)}.csv`, buildPlannedCsvString(appState), 'text/csv;charset=utf-8'); openPortableModal('csv'); });
  document.getElementById('closePortableModalBtn').addEventListener('click', () => document.getElementById('portableModal').classList.remove('open'));
  document.getElementById('copyModalTextBtn').addEventListener('click', async e => { const ta = document.getElementById('portableTextarea'); let ok = false; try { await navigator.clipboard.writeText(ta.value); ok = true; } catch (_e) { ta.select(); try { ok = document.execCommand('copy'); } catch (_e2) {} } e.currentTarget.textContent = ok ? 'Copied' : 'Selected (Ctrl/Cmd+C)'; setTimeout(() => { e.currentTarget.textContent = 'Copy to Clipboard'; }, 1200); });
  document.getElementById('downloadModalFileBtn').addEventListener('click', () => { const ta = document.getElementById('portableTextarea'), m = appState.modalMode, h = appState.configHash.slice(1); triggerBlobDownload(`trail-only-${m}-${appState.anchorDate}-${h}.${(m === 'json' || m === 'prev_json') ? 'json' : 'csv'}`, ta.value, (m === 'json' || m === 'prev_json') ? 'application/json;charset=utf-8' : 'text/csv;charset=utf-8'); });
  const jfi = document.getElementById('jsonFileInput');
  document.getElementById('browseJsonFileBtn').addEventListener('click', () => jfi.click());
  jfi.addEventListener('change', async () => { const f = jfi.files?.[0]; if (!f) return; const t = await f.text(); document.getElementById('portableTextarea').value = t; applyJsonFromModal(t); jfi.value = ''; });
  document.getElementById('applyJsonTextBtn').addEventListener('click', () => applyJsonFromModal(document.getElementById('portableTextarea').value));
  document.getElementById('portableModal').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.classList.remove('open'); });
  document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if (appState.openMsDropdown) { appState.openMsDropdown = null; renderMultiSelectFilters(); return; } if (document.getElementById('portableModal').classList.contains('open')) { document.getElementById('portableModal').classList.remove('open'); return; } if (appState.selectedUnitId !== null) closeInspector(); });
}

/**
 * Start the planner. `sample` is the built-in Dec 02 report ({ fileName, xlsxBase64, csvText });
 * `server` is the hosted site's shared plan (fetchSharedState), or null when opened from disk.
 */
/**
 * Rebuild: Tim retired the Regional LRC Email and Shift Compliance tabs (the Shop Breakdown lock email and
 * the Audit tab's next-day check replace them). Their tabs, the Shift Compliance KPI card and the header
 * Audit Prev Plan button are hidden (the code stays for the legacy parity run), and the remaining tabs are
 * renumbered 0, 1, 2, ... Tim also retired the Network Shop Pit Availability strip (pit caps stay under the header's
 * Adjust Pit Capacity).
 */
const RETIRED_VIEWS = new Set(['lrc', 'compliance']);
function retireOldTabs() {
  for (const sel of ['.view-tab[data-view="lrc"]', '.view-tab[data-view="compliance"]', '#auditPrevPlanTopBtn', '#kpiComplianceCard', '.shop-strip-card']) {
    const el = document.querySelector(sel);
    if (el) { el.hidden = true; el.style.display = 'none'; }
  }
  let n = 0;
  document.querySelectorAll('.view-tab').forEach((t) => {
    if (t.hidden) return;
    const first = t.firstChild;
    if (first && first.nodeType === 3) first.nodeValue = first.nodeValue.replace(/^\s*\d+\./, `${n}.`);
    n++;
  });
}

export async function startApp({ sample, server }) {
  if (LEGACY_NETWORK) document.querySelectorAll('[data-rebuild-network]').forEach(el => el.parentNode.removeChild(el));
  else { document.querySelectorAll('[data-legacy-only]').forEach(el => el.parentNode.removeChild(el)); retireOldTabs(); }
  appState.sample = sample;
  const saved = loadPlan();
  if (saved) {
    appState.fileName = saved.fileName || appState.fileName; appState.rawRows = saved.rawRows;
    if (Canonicalizer.parseEpochDay(saved.anchorDate) !== null) appState.anchorDate = saved.anchorDate;
    appState.winterPriorityActive = saved.winterPriorityActive !== false;
    if (saved.shopConfigs) appState.shopConfigs = Object.assign(StateVault.cloneFactoryShops(), saved.shopConfigs);
    appState.unitOverrides = StateVault.cleanOverrides(saved.unitOverrides);
    appState.previousPlan = saved.previousPlan || null;
    if (saved.commitmentChecks && typeof saved.commitmentChecks === 'object') appState.commitmentChecks = saved.commitmentChecks;
    if (saved.previousReport && Array.isArray(saved.previousReport.rows)) appState.previousReport = saved.previousReport;
    if (saved.shopCalls && typeof saved.shopCalls === 'object') appState.shopCalls = saved.shopCalls;
    if (saved.lrcEmailConfig && saved.lrcEmailConfig.days && saved.lrcEmailConfig.sections) appState.lrcEmailConfig = saved.lrcEmailConfig;
  }
  initSync({ server, recompute: recomputeAll, renderSync });
  if (appState.rawRows.length) appState.outdatedStatus = Canonicalizer.checkOutdatedReport(appState.fileName, appState.rawRows);
  initIdentity({ where: sync.hosted ? 'Shared with every planner on this site.' : 'Opened from disk: saved in this browser only.' });
  wireEvents();
  wireAccountability();
  window.addEventListener('pagehide', flushNow);
  if (!appState.rawRows.length) { await loadBuiltinSample({ silent: true }); resetLogged(); }
  else recomputeAll({ fromSync: true });
  // rebuild: the day starts on the shop calls (the original opened on the triage workbench)
  if (!LEGACY_NETWORK) switchMainView('calls');

  // the original exposed these for its console self-tests; kept for the e2e parity check and debugging
  window.runSelfTests = () => runSelfTests(sample);
  window.ComplianceEngine = ComplianceEngine;
  window.NoteDiffEngine = NoteDiffEngine;
  window.DispatchRenderer = { isLrcShopEligible, formatLrcVectorCell, buildLrcShopHtml, buildUnassignedNocExceptionsHtml, buildAllShopsCombinedHtml };
  window.trailPlanner = { appState, flushNow, pollNow, syncNow, sync };
}

/** Shop Calls (tab 0): pick a call, commit units, mark a call done, lock in and send. */
function setCalls(rec) { appState.shopCalls = trimCalls(Object.assign({}, appState.shopCalls, { [appState.anchorDate]: rec })); }
async function copyHtml(btn, el) {
  let ok = false;
  try { if (navigator.clipboard && window.ClipboardItem) { await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([el.innerHTML], { type: 'text/html' }), 'text/plain': new Blob([el.innerText], { type: 'text/plain' }) })]); ok = true; } } catch (_e) { ok = false; }
  if (!ok) { const sel = window.getSelection(), r = document.createRange(); r.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(r); try { ok = document.execCommand('copy'); } catch (_e) { ok = false; } sel.removeAllRanges(); }
  const t = btn.textContent; btn.textContent = ok ? 'Copied' : 'Select and press Ctrl+C'; setTimeout(() => { btn.textContent = t; }, 1500);
}
function wireShopCalls() {
  const view = document.getElementById('callsView'); if (!view) return;
  view.addEventListener('click', async (e) => {
    const t = e.target;
    const commit = t.closest('[data-call-commit]');
    if (commit) {
      e.stopPropagation();
      const id = commit.getAttribute('data-call-commit'), cur = Object.assign({}, appState.unitOverrides[id] || {});
      cur.confirmedAddressed = !cur.confirmedAddressed; appState.unitOverrides[id] = cur; appState.unitOverrides = StateVault.cleanOverrides(appState.unitOverrides);
      recomputeAll(); return;
    }
    const done = t.closest('[data-call-done]');
    if (done) {
      const k = done.getAttribute('data-call-done'), rec = callsToday();
      if (!rec.shops[k]) setCalls(markCall(rec, appState.anchorDate, k, { by: plannerName() || 'unknown', at: new Date().toISOString() }));
      appState.callKey = done.getAttribute('data-call-next'); recomputeAll(); window.scrollTo({ top: view.getBoundingClientRect().top + window.scrollY - 220 }); return;
    }
    const undo = t.closest('[data-call-undo]');
    if (undo) { setCalls(markCall(callsToday(), appState.anchorDate, undo.getAttribute('data-call-undo'), { done: false })); recomputeAll(); return; }
    const key = t.closest('[data-call-key]');
    if (key) { appState.callKey = key.getAttribute('data-call-key'); renderShopCalls(); return; }
    if (t.closest('#callLockBtn')) {
      await flushNow();   // log the latest commitments first, so the lock names who made them
      const lock = lockCommitments({ units: appState.plannedUnits, commitments: appState.commitments, anchorDate: appState.anchorDate, fileName: appState.fileName, by: plannerName() || 'unknown', at: new Date().toISOString() });
      if (lock) { setCalls(Object.assign({}, callsToday(), { date: appState.anchorDate, lock })); recomputeAll(); }
      return;
    }
    if (t.closest('#callCopyHtmlBtn')) { copyHtml(t.closest('#callCopyHtmlBtn'), document.getElementById('callEmail')); return; }
    if (t.closest('#callCopyToBtn')) { const b = t.closest('#callCopyToBtn'), mb = lockMailboxes(callsToday().lock, appState.shopConfigs); try { await navigator.clipboard.writeText(mb); } catch (_e) { /* shown below */ } const p = b.textContent; b.textContent = `Copied: ${mb}`; setTimeout(() => { b.textContent = p; }, 1500); return; }
    const bdCtx = () => ({ units: appState.plannedUnits, shopConfigs: appState.shopConfigs, winterPriorityActive: appState.winterPriorityActive, anchorDate: appState.anchorDate });
    const bdTo = () => callKeys().flatMap((k) => callShops(k)).map((c) => appState.shopConfigs[c].lrcMailbox).join('; ');
    if (t.closest('#bdCopyBtn')) { const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:-99999px;top:0;'; box.innerHTML = buildBreakdownHtml(bdCtx()); document.body.appendChild(box); await copyHtml(t.closest('#bdCopyBtn'), box); box.parentNode.removeChild(box); return; }
    if (t.closest('#bdHtmlBtn')) { triggerBlobDownload(`trail-only-shop-breakdown-${appState.anchorDate}.html`, richHtmlDocument(`Trail-Only Shop Breakdown ${appState.anchorDate}`, buildBreakdownHtml(bdCtx()), bdTo()), 'text/html;charset=utf-8'); return; }
    if (t.closest('#bdCsvBtn')) { triggerBlobDownload(`trail-only-shop-breakdown-${appState.anchorDate}.csv`, buildBreakdownCsvString(bdCtx()), 'text/csv;charset=utf-8'); return; }
    if (t.closest('#bdToBtn')) { const b = t.closest('#bdToBtn'), mb = bdTo(); try { await navigator.clipboard.writeText(mb); } catch (_e) { /* shown below */ } const pv = b.textContent; b.textContent = 'Copied'; setTimeout(() => { b.textContent = pv; }, 1500); return; }
    if (t.closest('#callHtmlBtn')) { const lock = callsToday().lock; triggerBlobDownload(`trail-only-commitments-${appState.anchorDate}.html`, richHtmlDocument(`Trail-Only Shop Commitments ${appState.anchorDate}`, document.getElementById('callEmail').innerHTML, lockMailboxes(lock, appState.shopConfigs)), 'text/html;charset=utf-8'); return; }
    if (t.closest('#callEmlBtn')) { triggerBlobDownload(`trail-only-commitments-${appState.anchorDate}.eml`, buildCommitmentEml(callsToday().lock, { units: appState.plannedUnits, shopConfigs: appState.shopConfigs, anchorDate: appState.anchorDate, calls: callsToday() }), 'message/rfc822'); return; }
    if (t.closest('#callCsvBtn')) { triggerBlobDownload(`trail-only-locked-commitments-${appState.anchorDate}.csv`, buildLockCsvString(callsToday().lock, { units: appState.plannedUnits, anchorDate: appState.anchorDate }), 'text/csv;charset=utf-8'); return; }
    const tr = t.closest('tr[data-unit-id]');
    if (tr) openInspector(tr.getAttribute('data-unit-id'));
  });
}
