/**
 * ⟲ History (hosted only, next to ⇅ Sync): the plans saved by the last 10 syncs, newest first, each with who
 * synced it, when, the report and its counts. Restore makes that plan the shared plan again for everyone
 * (a new sync, logged), so a restore can itself be undone from the same list. Nothing is read from KV until
 * the planner opens the list.
 */
import { escapeHtml } from '../core/format.js';
import { loadHistory, rollbackTo, pendingCount } from './sharedState.js';

let modal = null;
function ensureModal() {
  if (modal) return modal;
  modal = document.createElement('div');
  modal.className = 'modal-backdrop';
  modal.id = 'syncHistoryModal';
  modal.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="syncHistoryTitle"><div class="panel-header sync-hist-head"><div><h3 class="panel-title" id="syncHistoryTitle">Sync history: roll back</h3><div class="panel-sub">The shared plan as saved by each of the last 10 syncs. Restoring one makes it everyone's plan again on their next Sync; the restore is a sync of its own, so it can be undone here too.</div></div><button type="button" class="btn btn-sm" data-hist-close>✕</button></div><div class="modal-body" id="syncHistoryBody"></div></div>`;
  modal.addEventListener('click', async (e) => {
    if (e.target === modal || e.target.closest('[data-hist-close]')) { modal.classList.remove('open'); return; }
    const b = e.target.closest('[data-hist-restore]');
    if (!b) return;
    const r = Number(b.getAttribute('data-hist-restore'));
    if (!window.confirm(`Restore the shared plan as it was after sync #${r}? Every planner gets it on their next Sync. You can undo this from the same list.`)) return;
    b.disabled = true;
    try { await rollbackTo(r); modal.classList.remove('open'); }
    catch (err) { show(`<div class="error-banner" style="display:block;">${escapeHtml(err.message || String(err))}</div>`, false); }
  });
  document.body.appendChild(modal);
  return modal;
}

const when = (iso) => { const d = new Date(iso); return isNaN(d) ? '—' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };

function show(html, replace = true) {
  const body = document.getElementById('syncHistoryBody');
  if (replace) body.innerHTML = html; else body.insertAdjacentHTML('afterbegin', html);
}

export async function openSyncHistory() {
  ensureModal().classList.add('open');
  show('<div class="muted">Loading the last 10 syncs…</div>');
  try {
    const { rev, states } = await loadHistory();
    const pending = pendingCount();
    const warn = pending ? `<div class="sync-hist-warn">This window has ${pending} unsynced change${pending === 1 ? '' : 's'}. Sync or ↺ Revert them before restoring.</div>` : '';
    if (!states.length) { show(`${warn}<div class="muted">No syncs saved yet. Each Sync from now on keeps the plan it saved (the last 10).</div>`); return; }
    const rows = states.map((s) => `<tr${s.rev === rev ? ' class="current"' : ''}><td class="mono"><strong>#${s.rev}</strong></td><td class="nowrap">${escapeHtml(when(s.savedAt))}</td><td>${escapeHtml(s.by || '—')}</td><td title="${escapeHtml(s.file || '')}">${escapeHtml(String(s.file || 'no report').replace(/^Trail Only Preformatted Report-?\s*/i, ''))}</td><td class="num">${s.committed}</td><td class="num">${s.notes}</td><td>${s.rev === rev ? '<span class="badge badge-green">Current</span>' : `<button type="button" class="btn btn-sm" data-hist-restore="${s.rev}"${pending ? ' disabled' : ''}>Restore</button>`}</td></tr>`).join('');
    show(`${warn}<div class="table-wrap"><table class="data-table sync-hist-table"><thead><tr><th>Sync</th><th>When</th><th>By</th><th>Report</th><th class="num">Committed</th><th class="num">Notes</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`);
  } catch (err) {
    show(`<div class="error-banner" style="display:block;">Could not load the sync history: ${escapeHtml(err.message || String(err))}</div>`);
  }
}
