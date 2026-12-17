/** View 5: compare two LMS reports note by note (newly generated / closed / persistent). */
import { LEGACY_NETWORK } from '../core/constants.js';
import { appState } from './state.js';
import { IngestEngine } from '../core/ingest.js';
import { NoteDiffEngine } from '../core/noteDiff.js';
import { escapeHtml, formatStationDisplay } from '../core/format.js';
import { getFilteredCompareRecords } from '../core/filters.js';
import { showError, clearError } from './banners.js';
import { checkForCompare, shopRecordInOrder, countOutcomes } from '../core/commitCheck.js';
import { CALL_REGIONS } from '../core/constants.js';

const slotFrom = (fileName, rows) => { const e = NoteDiffEngine.extractNotes(rows); return { fileName, rows, noteCount: e.map.size, unitCount: e.unitIds.size }; };

/**
 * Default comparison: once a later day's report has replaced an earlier one, File A is the earlier
 * report and File B today's, until the planner picks files by hand (compareManual).
 */
export function autoCompare() {
  const prev = appState.previousReport;
  if (appState.compareManual || !prev || !prev.rows || !appState.rawRows.length) return false;
  const a = appState.compareFileA, b = appState.compareFileB;
  if (a && b && a.auto && b.auto && a.fileName === prev.fileName && b.fileName === appState.fileName && b.rows === appState.rawRows) return false;
  appState.compareFileA = Object.assign(slotFrom(prev.fileName, prev.rows), { auto: true });
  appState.compareFileB = Object.assign(slotFrom(appState.fileName, appState.rawRows), { auto: true });
  appState.noteDiffResult = NoteDiffEngine.compareReports(appState.compareFileA.rows, appState.compareFileB.rows, appState.compareFileA, appState.compareFileB);
  return true;
}
/** Back to the default yesterday-vs-today comparison. */
export function useDefaultCompare() { appState.compareManual = false; appState.compareFileA = null; appState.compareFileB = null; autoCompare(); renderCompareView(); }

export function recomputeNoteDiff() { appState.noteDiffResult = (appState.compareFileA && appState.compareFileB) ? NoteDiffEngine.compareReports(appState.compareFileA.rows, appState.compareFileB.rows, appState.compareFileA, appState.compareFileB) : null; renderCompareView(); }
export async function loadCompareFile(slot, buf, fn) {
  clearError();
  try { const p = await IngestEngine.ingestBuffer(buf), e = NoteDiffEngine.extractNotes(p.rows); const d = { fileName: fn, rows: p.rows, noteCount: e.map.size, unitCount: e.unitIds.size }; appState.compareManual = true; if (slot === 'A') appState.compareFileA = d; else appState.compareFileB = d; recomputeNoteDiff(); }
  catch (err) { showError(`File ${slot} (${fn}): ` + (err.message || String(err))); }
}
export function useActiveReportForCompare(slot) {
  if (!appState.rawRows.length) return;
  const e = NoteDiffEngine.extractNotes(appState.rawRows), d = { fileName: appState.fileName, rows: appState.rawRows.slice(), noteCount: e.map.size, unitCount: e.unitIds.size };
  appState.compareManual = true;
  if (slot === 'A') appState.compareFileA = d; else appState.compareFileB = d; recomputeNoteDiff();
}
export function renderCompareTableRows(diff) {
  const tbody = document.getElementById('compareTableBody'), emptyEl = document.getElementById('compareEmptyState'), rows = getFilteredCompareRecords(appState, diff);
  if (!rows.length) { tbody.innerHTML = ''; emptyEl.style.display = 'block'; emptyEl.innerHTML = '<h4>No notes match current comparison filter</h4>'; return; }
  emptyEl.style.display = 'none';
  const sm = { NEW: { t: `Newly Generated Notes in ${diff.fileBName}`, bg: 'var(--amber-bg)', fg: 'var(--amber-ink)' }, CLOSED: { t: `Closed Notes (Cleared Since ${diff.fileAName})`, bg: 'var(--green-bg)', fg: 'var(--green-ink)' }, PERSISTENT: { t: 'Persistent / Open Notes', bg: 'var(--surface-alt)', fg: 'var(--ink)' } };
  let html = '', ls = '';
  for (const r of rows) {
    if (r.diffStatus !== ls) { ls = r.diffStatus; const m = sm[r.diffStatus]; html += `<tr><td colspan="8" style="background:${m.bg};color:${m.fg};font-weight:700;padding:7px 10px;border-bottom:1px solid var(--border);">${escapeHtml(m.t)}</td></tr>`; }
    const sb = r.diffStatus === 'NEW' ? '<span class="badge badge-amber">NEW NOTE</span>' : (r.diffStatus === 'CLOSED' ? '<span class="badge badge-green">CLOSED</span>' : '<span class="badge">OPEN</span>');
    html += `<tr class="${r.diffStatus === 'NEW' ? 'row-warn' : ''}" data-compare-unit="${escapeHtml(r.id)}"><td>${sb}</td><td class="mono"><strong>${escapeHtml(r.id)}</strong></td><td class="mono">${escapeHtml(r.locoType)}</td><td class="defect-cell">${escapeHtml(r.notification)}</td><td class="mono" style="font-size:11.5px;">${escapeHtml(r.notifDate || '—')}</td><td class="num">${r.trailOnlyHours.toLocaleString()}h</td><td>${escapeHtml(formatStationDisplay(r.diffStatus === 'CLOSED' ? r.prevLocation : r.currLocation))}${r.shop ? ` <span class="badge badge-dark">${escapeHtml(r.shop)}</span>` : ''}</td><td>${escapeHtml(r.subType)}</td></tr>`;
  }
  tbody.innerHTML = html;
}
export function renderCompareView() {
  const prev = appState.previousReport, isAuto = !appState.compareManual && Boolean(appState.compareFileA && appState.compareFileA.auto && appState.compareFileB && appState.compareFileB.auto);
  const pill = document.getElementById('compareAutoPill'), def = document.getElementById('compareDefaultBtn');
  pill.style.display = isAuto ? 'inline-flex' : 'none';
  def.style.display = prev && prev.rows && !isAuto ? 'inline-flex' : 'none';
  if (prev) def.title = `Compare ${prev.fileName} (previous report) with ${appState.fileName}`;
  document.getElementById('compareSlotCardA').classList.toggle('loaded', Boolean(appState.compareFileA));
  document.getElementById('compareFileLabelA').textContent = appState.compareFileA ? appState.compareFileA.fileName : 'Not loaded';
  document.getElementById('compareMetaA').textContent = appState.compareFileA ? `${appState.compareFileA.noteCount} notes · ${appState.compareFileA.unitCount} units` : '—';
  document.getElementById('compareSlotCardB').classList.toggle('loaded', Boolean(appState.compareFileB));
  document.getElementById('compareFileLabelB').textContent = appState.compareFileB ? appState.compareFileB.fileName : 'Not loaded';
  document.getElementById('compareMetaB').textContent = appState.compareFileB ? `${appState.compareFileB.noteCount} notes · ${appState.compareFileB.unitCount} units` : '—';
  const hasBoth = Boolean(appState.compareFileA && appState.compareFileB && appState.noteDiffResult);
  document.getElementById('swapCompareFilesBtn').disabled = !(appState.compareFileA || appState.compareFileB);
  document.getElementById('clearCompareFilesBtn').style.display = (appState.compareFileA || appState.compareFileB) ? 'inline-flex' : 'none';
  document.getElementById('exportCompareCsvBtn').disabled = !hasBoth;
  const stripEl = document.getElementById('compareSummaryStrip');
  if (!hasBoth) { document.getElementById('compareChangesCount').textContent = '0'; stripEl.style.display = 'none'; const perf = document.getElementById('compareShopPerf'); if (perf) perf.style.display = 'none'; document.getElementById('compareTableBody').innerHTML = ''; document.getElementById('compareEmptyState').style.display = 'block'; return; }
  const d = appState.noteDiffResult; document.getElementById('compareChangesCount').textContent = String(LEGACY_NETWORK ? d.newCount + d.closedCount : d.newUnitsCount + d.clearedUnitsCount);
  stripEl.style.display = 'grid';
  if (LEGACY_NETWORK) {
  stripEl.innerHTML = `<div class="audit-stat-box"><span class="audit-stat-label">Newly Generated</span><span class="audit-stat-val" style="color:var(--amber-ink);">+${d.newCount}</span></div><div class="audit-stat-box"><span class="audit-stat-label">Closed Notes</span><span class="audit-stat-val" style="color:var(--green-ink);">-${d.closedCount}</span></div><div class="audit-stat-box"><span class="audit-stat-label">Persistent / Open</span><span class="audit-stat-val">${d.persistentCount}</span></div><div class="audit-stat-box"><span class="audit-stat-label">Net Delta</span><span class="audit-stat-val">${d.netDelta > 0 ? '+' : ''}${d.netDelta}</span></div>`;
  } else {
    // rebuild: the cards count locomotives (a loco can carry several notes); the note counts sit underneath
    const both = d.unitsBCount - d.newUnitsCount, unitDelta = d.newUnitsCount - d.clearedUnitsCount;
    const box = (label, val, color, sub) => `<div class="audit-stat-box"><span class="audit-stat-label">${label}</span><span class="audit-stat-val"${color ? ` style="color:${color};"` : ''}>${val}</span><span class="muted" style="font-size:11px;">${sub}</span></div>`;
    stripEl.innerHTML = box('Newly Generated (Units)', `+${d.newUnitsCount}`, 'var(--amber-ink)', `New to the report · ${d.newCount} new note(s)`)
      + box('Closed (Units)', `-${d.clearedUnitsCount}`, 'var(--green-ink)', `Cleared off the report · ${d.closedCount} closed note(s)`)
      + box('Still on Both Reports', String(both), '', `${d.persistentCount} open note(s)`)
      + box('Net Delta (Units)', `${unitDelta > 0 ? '+' : ''}${unitDelta}`, '', `Notes: ${d.netDelta > 0 ? '+' : ''}${d.netDelta}`);
    renderShopPerformance();
  }
  renderCompareTableRows(d);
}

/**
 * Rebuild: under the Compare cards, each shop's commitments on File A against File B (closed v committed),
 * from the next-day check that scored them. Shops in call order (South, West, East).
 */
function renderShopPerformance() {
  const el = document.getElementById('compareShopPerf');
  if (!el) return;
  el.style.display = 'block';
  const a = appState.compareFileA, b = appState.compareFileB, chk = checkForCompare(appState.commitmentChecks, a.fileName, b.fileName);
  const head = '<div class="compare-shop-perf-head"><strong>Performance by shop: closed v committed</strong>';
  if (!chk) { el.innerHTML = `${head}<span class="muted">No commitments were recorded on File A's report, so there is nothing to score against File B.</span></div>`; return; }
  const order = CALL_REGIONS.flatMap((r) => r.shops), region = (s) => (CALL_REGIONS.find((r) => r.shops.includes(s)) || {}).label || '';
  const rows = shopRecordInOrder(chk.results, order), all = countOutcomes(chk.results);
  const pct = (x) => (x.counted ? `${x.closeRate}%` : '—');
  const tone = (x) => (!x.counted ? '' : x.closeRate >= 80 ? 'good' : x.closeRate >= 50 ? 'mid' : 'bad');
  const bar = (x) => `<span class="perf-bar" title="${x.CLOSED} closed, ${x.AT_SHOP} at shop, ${x.MISSED} missed"><span class="perf-closed" style="width:${x.total ? (x.CLOSED / x.total) * 100 : 0}%"></span><span class="perf-atshop" style="width:${x.total ? (x.AT_SHOP / x.total) * 100 : 0}%"></span><span class="perf-late" style="width:${x.total ? (x.IN_TRANSIT / x.total) * 100 : 0}%"></span></span>`;
  const name = (s) => (appState.shopConfigs[s] ? `${s} — ${appState.shopConfigs[s].name}` : s);
  const tr = (x, cls = '') => `<tr class="${cls}"><td>${cls ? '<strong>All shops</strong>' : `<strong>${escapeHtml(name(x.shop))}</strong> <span class="muted">${escapeHtml(region(x.shop))}</span>`}</td><td class="num">${x.total}</td><td class="num perf-c">${x.CLOSED}</td><td class="num">${x.AT_SHOP}</td><td class="num">${x.IN_TRANSIT}</td><td class="num${x.MISSED ? ' perf-m' : ''}">${x.MISSED}</td><td class="num perf-rate ${tone(x)}">${pct(x)}</td><td>${bar(x)}</td></tr>`;
  el.innerHTML = `${head}<span class="muted">Committed on ${escapeHtml(chk.fromFile || chk.fromDate)}, checked on ${escapeHtml(chk.toFile || chk.toDate)}. Closed % leaves out units whose train had not arrived.</span></div>`
    + `<div class="table-wrap"><table class="data-table compare-shop-table"><thead><tr><th>Shop</th><th class="num">Committed</th><th class="num">Closed</th><th class="num">At shop, not closed</th><th class="num" title="On a train that had not arrived: not counted">Train late</th><th class="num">Missed</th><th class="num">Closed %</th><th></th></tr></thead><tbody>${rows.map((x) => tr(x)).join('')}${tr(Object.assign({ shop: '' }, all), 'perf-total')}</tbody></table></div>`;
}
