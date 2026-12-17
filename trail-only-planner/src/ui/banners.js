/** Error banner and the outdated-report / audit-gap warnings. */
import { appState } from './state.js';
import { escapeHtml } from '../core/format.js';

export function showError(msg) { document.getElementById('errorBannerText').textContent = msg; document.getElementById('errorBanner').classList.add('visible'); }
export function clearError() { document.getElementById('errorBanner').classList.remove('visible'); }
export function renderOutdatedFileWarning() {
  const st = appState.outdatedStatus, badge = document.getElementById('outdatedFileBadge'), banner = document.getElementById('outdatedFileBanner'), txt = document.getElementById('outdatedFileBannerText');
  if (badge && banner && txt) {
    if (st?.isOutdated) {
      badge.style.display = 'inline-flex'; badge.textContent = `Outdated (${st.daysOld}d old)`;
      if (!appState.outdatedDismissed) { txt.innerHTML = `<strong>Outdated Report File Detected:</strong> <code>${escapeHtml(appState.fileName)}</code> is dated <strong>${escapeHtml(st.fileDateIso)}</strong> (${st.daysOld} ${st.daysOld === 1 ? 'day' : 'days'} older than today, ${escapeHtml(st.todayIso)}).`; banner.classList.add('visible'); }
      else banner.classList.remove('visible');
    } else { badge.style.display = 'none'; banner.classList.remove('visible'); }
  }
  const g = document.getElementById('auditGapBadge');
  if (g) {
    if (appState.previousPlan && appState.auditDateDelta) {
      const dd = appState.auditDateDelta; g.style.display = 'inline-flex';
      if (dd.status === 'MULTI_DAY_GAP') { g.className = 'badge badge-amber'; g.textContent = `Audit: +${dd.deltaDays}d gap`; }
      else if (dd.status === 'CONTIGUOUS') { g.className = 'badge badge-green'; g.textContent = `Audit: ${appState.previousPlan.anchorDate} (+1d)`; }
      else { g.className = 'badge badge-red'; g.textContent = `Audit Date Mismatch (${dd.deltaDays}d)`; }
    } else g.style.display = 'none';
  }
}
