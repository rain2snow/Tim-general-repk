/**
 * View 6: Accountability. Commitments in force with who made them and when, the priority units nobody
 * owns yet, and the activity log; plus the "committed by" badge and the Inspector's per-unit history.
 * The log comes from this browser (opened from disk) or from everyone on the hosted site.
 */
import { appState } from './state.js';
import { StateVault } from '../core/vault.js';
import { buildAccountability, buildAccountabilityCsvString, COMMIT_STATUS_LABELS } from '../core/accountability.js';
import { unitHistory } from '../core/shared.js';
import { escapeHtml, humanActionLabel, humanCategoryLabel, formatStationDisplay, actionBadgeClass } from '../core/format.js';

const KIND_BADGE = { COMMIT: 'badge-green', UNCOMMIT: 'badge-amber', QUICKFIX: 'badge-blue', QUICKFIX_UNDO: 'badge-amber', HOLD: 'badge-blue', HOLD_UNDO: 'badge-amber', SHOP: 'badge-blue', NOTE: '', CAPACITY: '', SETTING: '', REPORT: 'badge-dark', AUDIT: '' };
const KIND_LABEL = { COMMIT: 'Committed', UNCOMMIT: 'Withdrawn', QUICKFIX: 'Quick fix', QUICKFIX_UNDO: 'SAP hold', HOLD: 'Yard hold', HOLD_UNDO: 'Hold released', SHOP: 'Shop', NOTE: 'Note', CAPACITY: 'Capacity', SETTING: 'Setting', REPORT: 'Report', AUDIT: 'Audit' };

/** "Dec 11, 14:03" in the planner's time zone. */
export function shortWhen(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  return d.toLocaleString('en-CA', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
}
/** "45m ago", "5h ago", "2d 3h ago". */
export function ago(iso, now = Date.now()) {
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms)) return '';
  const m = Math.max(0, Math.round(ms / 60000));
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ${h % 24}h ago`;
}

/** The triage / shop-truck "committed" badge; names the planner and time when the log knows them. */
export function committedBadge(u) {
  const c = u.commitment;
  if (!c) return '<span class="badge badge-green">✓ Committed to Address</span>';
  return `<span class="badge badge-green" title="Committed by ${escapeHtml(c.by)} at ${escapeHtml(new Date(c.at).toLocaleString())}">✓ Committed · ${escapeHtml(c.by)} · ${escapeHtml(shortWhen(c.at))}</span>`;
}

/** The Inspector's history list for one unit. */
export function renderUnitHistory(id) {
  const el = document.getElementById('inspHistory');
  if (!el) return;
  const rows = unitHistory(appState.log, id);
  el.innerHTML = rows.length
    ? rows.map((e) => `<div class="insp-history-row"><span class="badge ${KIND_BADGE[e.kind] || ''}">${escapeHtml(KIND_LABEL[e.kind] || e.kind)}</span><div><div>${escapeHtml(e.text)}</div><div class="muted" style="font-size:11px;">${escapeHtml(e.by || 'unknown')} · ${escapeHtml(shortWhen(e.at))} (${escapeHtml(ago(e.at))})</div></div></div>`).join('')
    : '<div class="muted" style="font-size:11.5px;">No commitments or changes recorded for this unit yet.</div>';
}

function current() {
  return buildAccountability({ units: appState.plannedUnits, overrides: appState.unitOverrides, log: appState.log, shopConfigs: appState.shopConfigs });
}

export function buildAccountabilityCsv() {
  return buildAccountabilityCsvString(current(), StateVault.formatAuditStamp(appState, appState.configHash));
}

const statusBadge = (s) => `<span class="badge ${s === 'CLEARED' ? 'badge-green' : (s === 'AT_SHOP' ? 'badge-blue' : 'badge-amber')}">${escapeHtml(COMMIT_STATUS_LABELS[s])}</span>`;
const locCell = (u) => `<div><strong>${escapeHtml(formatStationDisplay(u.canonPresent))}</strong> <span class="muted">(${u.hoursAtPresent}h)</span></div>${u.train ? `<div class="muted" style="font-size:11.5px;"><span class="mono">${escapeHtml(u.train)}</span> → ${escapeHtml(formatStationDisplay(u.canonDest))}</div>` : ''}`;
const planCell = (u) => `${u.targetShop ? `<span class="badge badge-dark">${escapeHtml(u.targetShop)}</span> ` : ''}<span class="badge ${actionBadgeClass(u.action)}">${escapeHtml(humanActionLabel(u.action))}</span>`;

export function renderAccountability() {
  const acc = current(), person = appState.accountabilityPerson;
  document.getElementById('accountabilityCount').textContent = String(acc.counts.committed);

  const sel = document.getElementById('accountabilityPersonFilter');
  const names = acc.people.map((p) => p.by);
  if (person !== 'ALL' && !names.includes(person)) names.push(person);
  sel.innerHTML = '<option value="ALL">All planners</option>' + names.map((n) => `<option value="${escapeHtml(n)}" ${n === person ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('');

  const c = acc.counts;
  const top = acc.people.slice(0, 4).map((p) => `${escapeHtml(p.by)} ${p.total}`).join(' · ');
  document.getElementById('accountabilitySummaryStrip').innerHTML =
    `<div class="audit-stat-box"><span class="audit-stat-label">Committed Units</span><span class="audit-stat-val">${c.committed}</span><span class="muted" style="font-size:11px;">${top || 'No commitments yet'}</span></div>` +
    `<div class="audit-stat-box"><span class="audit-stat-label">Open (Not At Shop)</span><span class="audit-stat-val" style="color:${c.open ? 'var(--amber-ink)' : 'var(--ink)'};">${c.open}</span></div>` +
    `<div class="audit-stat-box"><span class="audit-stat-label">At Target Shop</span><span class="audit-stat-val" style="color:var(--blue-ink);">${c.atShop}</span></div>` +
    `<div class="audit-stat-box"><span class="audit-stat-label">Cleared From Report</span><span class="audit-stat-val" style="color:var(--green-ink);">${c.cleared}</span></div>` +
    `<div class="audit-stat-box"><span class="audit-stat-label">Priority Units With No Owner</span><span class="audit-stat-val" style="color:${c.unowned ? 'var(--red-ink)' : 'var(--green-ink)'};">${c.unowned}</span><span class="muted" style="font-size:11px;">${c.unownedFra} FRA overdue</span></div>`;

  const commits = acc.commitments.filter((x) => person === 'ALL' || (x.by || 'Not recorded') === person);
  document.getElementById('accCommitSub').textContent = person === 'ALL' ? `${commits.length} unit(s), open first, oldest first` : `${commits.length} unit(s) committed by ${person}`;
  document.getElementById('accCommitEmpty').style.display = commits.length ? 'none' : 'block';
  document.getElementById('accCommitBody').innerHTML = commits.map((x) => {
    const u = x.unit;
    const who = x.by ? `<strong>${escapeHtml(x.by)}</strong>` : '<span class="muted">Not recorded</span>';
    const when = x.at ? `<div class="mono" style="font-size:11.5px;">${escapeHtml(shortWhen(x.at))}</div><div class="muted" style="font-size:11px;">${escapeHtml(ago(x.at))}</div>` : '<span class="muted">—</span>';
    if (!u) return `<tr class="acc-cleared"><td class="mono"><strong>${escapeHtml(x.id)}</strong></td><td>${who}</td><td>${when}</td><td>${statusBadge(x.status)}</td><td colspan="3" class="muted">No longer on the trail-only report</td><td class="defect-cell">${x.note ? `<div style="color:var(--blue-ink);font-weight:600;">Shift Note: ${escapeHtml(x.note)}</div>` : ''}<button type="button" class="inline-act-btn" data-acc-release="${escapeHtml(x.id)}">Release commitment</button></td></tr>`;
    return `<tr data-unit-id="${escapeHtml(u.id)}" class="${x.status === 'OPEN' && u.isFraOverdue ? 'row-fra' : ''}"><td class="mono"><strong>${escapeHtml(u.id)}</strong><br><span class="row-edit-link">Edit ▸</span></td><td>${who}</td><td>${when}</td><td>${statusBadge(x.status)}</td><td>${planCell(u)}</td><td>${locCell(u)}</td><td class="num">${u.trailOnlyHours.toLocaleString()}h</td><td class="defect-cell"><div>${escapeHtml(u.notification)}</div>${x.note ? `<div style="font-size:11.5px;margin-top:3px;color:var(--blue-ink);font-weight:600;">Shift Note: ${escapeHtml(x.note)}</div>` : ''}</td></tr>`;
  }).join('');

  document.getElementById('accUnownedEmpty').style.display = acc.unowned.length ? 'none' : 'block';
  document.getElementById('accUnownedBody').innerHTML = acc.unowned.map((u) => {
    const why = [u.isFraOverdue ? '<span class="badge badge-red">FRA Overdue</span>' : '', u.slotAllocated && u.dayBucket === 'DAY_0' ? '<span class="badge badge-green">Pit slot today</span>' : '', u.slotAllocated && u.dayBucket === 'DAY_1' ? '<span class="badge badge-green">Pit slot tomorrow</span>' : ''].filter(Boolean).join(' ');
    return `<tr data-unit-id="${escapeHtml(u.id)}" class="${u.isFraOverdue ? 'row-fra' : ''}"><td class="mono"><strong>${escapeHtml(u.id)}</strong><br><span class="row-edit-link">Edit ▸</span></td><td>${why}</td><td>${planCell(u)}</td><td>${locCell(u)}</td><td class="num">${u.trailOnlyHours.toLocaleString()}h</td><td class="defect-cell">${escapeHtml(u.notification)}<div class="muted" style="font-size:11px;">${escapeHtml(humanCategoryLabel(u.repairCategory))}</div></td><td><button type="button" class="inline-act-btn" data-inline-act="confirmaddressed" data-unit="${escapeHtml(u.id)}">✓ Commit to Address</button></td></tr>`;
  }).join('');

  const q = appState.accountabilityLogQuery.trim().toUpperCase();
  const log = appState.log.filter((e) => (person === 'ALL' || e.by === person) && (!q || [e.by, e.unit || '', e.text].join(' ').toUpperCase().includes(q))).slice().reverse();
  const shown = log.slice(0, 500);
  document.getElementById('accLogSub').textContent = `${log.length} change(s)${log.length > shown.length ? ', newest 500 shown' : ''}`;
  document.getElementById('accLogEmpty').style.display = shown.length ? 'none' : 'block';
  document.getElementById('accLogBody').innerHTML = shown.map((e) => `<tr><td class="mono" style="font-size:11.5px;white-space:nowrap;">${escapeHtml(shortWhen(e.at))}<div class="muted">${escapeHtml(ago(e.at))}</div></td><td><strong>${escapeHtml(e.by || 'unknown')}</strong></td><td class="mono">${e.unit ? `<a href="#" class="acc-unit-link" data-unit-link="${escapeHtml(e.unit)}">${escapeHtml(e.unit)}</a>` : '<span class="muted">—</span>'}</td><td><span class="badge ${KIND_BADGE[e.kind] || ''}">${escapeHtml(KIND_LABEL[e.kind] || e.kind)}</span> ${escapeHtml(e.text)}</td></tr>`).join('');
}
