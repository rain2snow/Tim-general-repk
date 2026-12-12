/** View 3: the Shift Compliance Auditor (yesterday's allocated units scored CLOSED / STAGED / ESCAPED). */
import { appState } from './state.js';
import { buildComplianceAuditorTableHtml } from '../core/lrcHtml.js';

export function renderComplianceAuditor() {
  const tbody = document.getElementById('complianceTableBody'), emptyEl = document.getElementById('complianceEmptyState'), stripEl = document.getElementById('complianceSummaryStrip');
  const res = appState.complianceAuditResult;
  if (!appState.previousPlan || !res) {
    document.getElementById('complianceAuditCount').textContent = '0'; stripEl.style.display = 'none';
    document.getElementById('exportAuditCsvBtn').disabled = true; document.getElementById('clearPrevPlanBtn').style.display = 'none';
    tbody.innerHTML = ''; emptyEl.style.display = 'block'; return;
  }
  emptyEl.style.display = 'none'; document.getElementById('complianceAuditCount').textContent = String(res.totalAllocated);
  document.getElementById('exportAuditCsvBtn').disabled = false; document.getElementById('clearPrevPlanBtn').style.display = 'inline-flex';
  document.getElementById('complianceAuditHeaderSub').textContent = `Baseline: ${appState.previousPlan.anchorDate} → Current: ${appState.anchorDate}`;
  stripEl.style.display = 'grid';
  stripEl.innerHTML = `<div class="audit-stat-box"><span class="audit-stat-label">Overall Compliance</span><span class="audit-stat-val">${res.compliancePct}%</span><span class="muted" style="font-size:11px;">${res.closed + res.staged} of ${res.totalAllocated - (res.inTransit || 0)}${res.inTransit ? ` · ${res.inTransit} late train(s) not counted` : ''}</span></div><div class="audit-stat-box"><span class="audit-stat-label">Closed &amp; Resolved</span><span class="audit-stat-val" style="color:var(--green-ink);">${res.closed} (${res.resolutionRate}%)</span></div><div class="audit-stat-box"><span class="audit-stat-label">Staged at Shop</span><span class="audit-stat-val" style="color:var(--blue-ink);">${res.staged} (${res.captureRate}%)</span></div><div class="audit-stat-box"><span class="audit-stat-label">Escaped / Defaulters</span><span class="audit-stat-val" style="color:${res.escaped ? 'var(--red-ink)' : 'var(--ink)'};">${res.escaped} (${res.escapeRate}%)</span></div>`;
  tbody.innerHTML = buildComplianceAuditorTableHtml(res, appState.complianceStatusFilter);
}
