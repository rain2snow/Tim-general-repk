/**
 * View 6: Accountability. Commitments in force with who made them and when, the priority units nobody
 * owns yet, and the activity log; plus the "committed by" badge and the Inspector's per-unit history.
 * The log comes from this browser (opened from disk) or from everyone on the hosted site.
 */
import { appState } from './state.js';
import { StateVault } from '../core/vault.js';
import { buildAccountability, buildAccountabilityCsvString, COMMIT_STATUS_LABELS } from '../core/accountability.js';
import { unitHistory } from '../core/shared.js';
import { sortedChecks, countOutcomes, trackRecord, missStreak, buildCommitCheckCsvString, CHECK_LABELS, shopRecord } from '../core/commitCheck.js';
import { escapeHtml, humanActionLabel, humanCategoryLabel, formatStationDisplay, actionBadgeClass } from '../core/format.js';

const KIND_BADGE = { COMMIT: 'badge-green', UNCOMMIT: 'badge-amber', QUICKFIX: 'badge-blue', QUICKFIX_UNDO: 'badge-amber', HOLD: 'badge-blue', HOLD_UNDO: 'badge-amber', SHOP: 'badge-blue', NOTE: '', CAPACITY: '', SETTING: '', REPORT: 'badge-dark', AUDIT: '', CHECK: 'badge-dark', CHECK_CLOSED: 'badge-green', CHECK_AT_SHOP: 'badge-blue', CHECK_MISSED: 'badge-red', CHECK_IN_TRANSIT: 'badge-amber', CALL: 'badge-blue', CALL_UNDO: 'badge-amber', LOCK: 'badge-dark', ETA: 'badge-blue', PLAN: 'badge-blue' };
const KIND_LABEL = { COMMIT: 'Committed', UNCOMMIT: 'Withdrawn', QUICKFIX: 'Quick fix', QUICKFIX_UNDO: 'SAP hold', HOLD: 'Yard hold', HOLD_UNDO: 'Hold released', SHOP: 'Shop', NOTE: 'Note', CAPACITY: 'Capacity', SETTING: 'Setting', REPORT: 'Report', AUDIT: 'Audit', CHECK: 'Next-day check', CHECK_CLOSED: 'Check: closed', CHECK_AT_SHOP: 'Check: at shop', CHECK_MISSED: 'Check: missed', CHECK_IN_TRANSIT: 'Check: train late', CALL: 'Shop call', CALL_UNDO: 'Call reopened', LOCK: 'Locked in', ETA: 'ETA window', PLAN: 'Plan (pit / bay)' };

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

/** The checks the selector points at: the latest one, one report date, or all kept checks. */
function selectedChecks() {
  const all = sortedChecks(appState.commitmentChecks), k = appState.accountabilityCheck;
  if (k === 'ALL') return all;
  const one = k !== 'LATEST' && appState.commitmentChecks[k];
  return one ? [one] : all.slice(0, 1);
}

export function buildCommitCheckCsv() {
  return buildCommitCheckCsvString(selectedChecks(), StateVault.formatAuditStamp(appState, appState.configHash));
}

const OUTCOME_BADGE = { CLOSED: 'badge-green', AT_SHOP: 'badge-blue', IN_TRANSIT: 'badge-amber', MISSED: 'badge-red' };
const dayLabel = (iso) => { const d = new Date(`${iso}T12:00:00Z`); return isNaN(d) ? String(iso) : d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }); };
const streakChip = (n) => (n > 0 ? ` <span class="badge badge-red" title="Scored missed on ${n} next-day check(s) in a row">Missed ${n} day${n > 1 ? 's' : ''} running</span>` : '');

function renderCommitCheck(person) {
  const all = sortedChecks(appState.commitmentChecks), latest = all[0];
  const missedNow = latest ? countOutcomes(latest.results).MISSED : 0;
  const tab = document.getElementById('accountabilityMissed');
  tab.style.display = missedNow ? 'inline-block' : 'none';
  tab.textContent = missedNow ? `${missedNow} missed` : '';
  tab.title = missedNow ? `${missedNow} commitment(s) from ${latest.fromDate} were missed on the ${latest.toDate} report` : '';

  const sel = document.getElementById('accCheckSelect');
  const k = appState.accountabilityCheck;
  sel.innerHTML = `<option value="LATEST" ${k === 'LATEST' ? 'selected' : ''}>Latest check</option>` +
    all.map((c) => `<option value="${escapeHtml(c.toDate)}" ${k === c.toDate ? 'selected' : ''}>${escapeHtml(dayLabel(c.toDate))} report (commitments of ${escapeHtml(dayLabel(c.fromDate))})</option>`).join('') +
    (all.length > 1 ? `<option value="ALL" ${k === 'ALL' ? 'selected' : ''}>All ${all.length} checks (track record)</option>` : '');
  document.getElementById('exportCheckCsvBtn').disabled = !all.length;
  document.getElementById('accCheckEmpty').style.display = all.length ? 'none' : 'block';
  document.getElementById('accCheckPanel').style.display = all.length ? 'block' : 'none';
  if (!all.length) { document.getElementById('accCheckSub').textContent = 'Runs when the next day\u2019s report is loaded'; return; }

  const list = selectedChecks();
  const one = list.length === 1 ? list[0] : null;
  document.getElementById('accCheckSub').textContent = one
    ? `${dayLabel(one.fromDate)} commitments checked against the ${dayLabel(one.toDate)} report · run by ${one.by} · ${shortWhen(one.at)}`
    : `${list.length} checks, ${dayLabel(list[list.length - 1].toDate)} to ${dayLabel(list[0].toDate)}`;
  const results = list.flatMap((c) => c.results.map((r) => Object.assign({ check: c }, r))).filter((r) => person === 'ALL' || (r.by || 'Not recorded') === person);
  const n = countOutcomes(results);
  document.getElementById('accCheckStrip').innerHTML =
    `<div class="audit-stat-box"><span class="audit-stat-label">Commitments Checked</span><span class="audit-stat-val">${n.total}</span><span class="muted" style="font-size:11px;">${person === 'ALL' ? 'All planners' : escapeHtml(person)}</span></div>` +
    `<div class="audit-stat-box"><span class="audit-stat-label">Closed</span><span class="audit-stat-val" style="color:var(--green-ink);">${n.CLOSED}</span><span class="muted" style="font-size:11px;">Gone from the next report</span></div>` +
    `<div class="audit-stat-box"><span class="audit-stat-label">At Shop, Not Closed</span><span class="audit-stat-val" style="color:var(--blue-ink);">${n.AT_SHOP}</span><span class="muted" style="font-size:11px;">At the committed shop</span></div>` +
    `<div class="audit-stat-box"><span class="audit-stat-label">Train Not Arrived</span><span class="audit-stat-val" style="color:var(--amber-ink);">${n.IN_TRANSIT}</span><span class="muted" style="font-size:11px;">Late train: not counted</span></div>` +
    `<div class="audit-stat-box"><span class="audit-stat-label">Missed</span><span class="audit-stat-val" style="color:${n.MISSED ? 'var(--red-ink)' : 'var(--ink)'};">${n.MISSED}</span><span class="muted" style="font-size:11px;">Still on the report, not at the shop</span></div>` +
    `<div class="audit-stat-box"><span class="audit-stat-label">Closed Rate</span><span class="audit-stat-val">${n.counted ? n.closeRate + '%' : '—'}</span></div>` +
    `<div class="audit-stat-box"><span class="audit-stat-label">Compliance</span><span class="audit-stat-val">${n.counted ? n.compliance + '%' : '—'}</span><span class="muted" style="font-size:11px;">Closed or at shop, late trains left out</span></div>`;

  const shops = shopRecord(results), closedAll = shops.reduce((s, x) => s + x.CLOSED, 0);
  const sc = document.getElementById('accShopClosed');
  if (sc) sc.innerHTML = shops.length ? `<span class="acc-shop-closed-label">Closed by shop</span>${shops.map((x) => `<span class="acc-shop-chip${x.CLOSED ? '' : ' none'}" title="${escapeHtml(x.shop)}: ${x.CLOSED} closed, ${x.AT_SHOP} at shop, ${x.MISSED} missed${x.IN_TRANSIT ? `, ${x.IN_TRANSIT} train not arrived` : ''} of ${x.total} committed"><strong>${escapeHtml(x.shop)}</strong> ${x.CLOSED}<span class="muted">/${x.total}</span></span>`).join('')}<span class="muted acc-shop-closed-total">${closedAll} note${closedAll === 1 ? '' : 's'} closed</span>` : '';

  const order = { MISSED: 0, IN_TRANSIT: 1, AT_SHOP: 2, CLOSED: 3 };
  results.sort((a, b) => String(b.check.toDate).localeCompare(String(a.check.toDate)) || (order[a.outcome] - order[b.outcome]) || (a.id < b.id ? -1 : 1));
  const onReport = new Set(appState.plannedUnits.map((u) => u.id)), unitById = new Map(appState.plannedUnits.map((u) => [u.id, u]));
  // checks saved before the train / defect were kept: take the train from that day's lock, the defect from today's report
  const lockedTrain = (r) => { const l = appState.shopCalls && appState.shopCalls[r.check.fromDate] && appState.shopCalls[r.check.fromDate].lock; const it = l && l.items ? l.items.find((i) => i.id === r.id) : null; return it && it.train ? it.train : null; };
  document.getElementById('accCheckBody').innerHTML = results.length ? results.map((r) => {
    const streak = r.outcome === 'MISSED' && r.check === latest ? missStreak(appState.commitmentChecks, r.id) : 0;
    const who = r.by ? `<strong>${escapeHtml(r.by)}</strong>${r.at ? `<div class="muted mono" style="font-size:11px;">${escapeHtml(shortWhen(r.at))}</div>` : ''}` : '<span class="muted">Not recorded</span>';
    const plan = `${r.targetShop ? `<span class="badge badge-dark">${escapeHtml(r.targetShop)}</span> ` : ''}${r.action ? `<span class="badge ${actionBadgeClass(r.action)}">${escapeHtml(humanActionLabel(r.action))}</span>` : ''}`;
    const where = r.outcome === 'CLOSED' ? '<span class="muted">Off the report (closed in SAP-PM)</span>'
      : `<div><strong>${escapeHtml(formatStationDisplay(r.location))}</strong></div>${r.train ? `<div class="muted mono" style="font-size:11.5px;">${escapeHtml(r.train)}</div>` : ''}`;
    const link = onReport.has(r.id) ? ' data-unit-id="' + escapeHtml(r.id) + '"' : '';
    const when = one ? '' : `<div class="muted" style="font-size:11px;">${escapeHtml(dayLabel(r.check.toDate))}</div>`;
    return `<tr${link} class="${r.outcome === 'MISSED' ? 'acc-missed' : ''}"><td class="mono"><strong>${escapeHtml(r.id)}</strong>${when}</td><td>${who}</td><td><span class="badge ${OUTCOME_BADGE[r.outcome]}">${escapeHtml(CHECK_LABELS[r.outcome])}</span>${streakChip(streak)}</td><td>${plan}</td><td>${where}</td><td>${(() => { const t = r.commitTrain || lockedTrain(r); return t ? `<div class="mono"><strong>${escapeHtml(t)}</strong></div>${r.commitWhere ? `<div class="muted" style="font-size:11px;">at ${escapeHtml(formatStationDisplay(r.commitWhere))}</div>` : ''}` : (r.commitWhere ? `<span class="muted">No train · ${escapeHtml(formatStationDisplay(r.commitWhere))}</span>` : '<span class="muted">—</span>'); })()}</td><td class="defect-cell">${(() => { const d = r.defect || (unitById.get(r.id) || {}).notification; return d ? `<div>${escapeHtml(d)}</div>` : ''; })()}${r.note ? `<div style="font-size:11.5px;margin-top:3px;color:var(--blue-ink);font-weight:600;">Note: ${escapeHtml(r.note)}</div>` : ''}${!r.defect && !(unitById.get(r.id) || {}).notification && !r.note ? '<span class="muted">—</span>' : ''}</td></tr>`;
  }).join('') : '<tr><td colspan="7" class="muted">No commitments by this planner in the selected check.</td></tr>';

  document.getElementById('accTrackBody').innerHTML = trackRecord(list).map((p) => `<tr><td><strong>${escapeHtml(p.by)}</strong></td><td class="num">${p.total}</td><td class="num">${p.CLOSED}</td><td class="num">${p.AT_SHOP}</td><td class="num">${p.IN_TRANSIT}</td><td class="num" style="${p.MISSED ? 'color:var(--red-ink);font-weight:700;' : ''}">${p.MISSED}</td><td class="num"><strong>${p.closeRate}%</strong></td></tr>`).join('');
}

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

  renderCommitCheck(person);

  const commits = acc.commitments.filter((x) => person === 'ALL' || (x.by || 'Not recorded') === person);
  document.getElementById('accCommitSub').textContent = person === 'ALL' ? `${commits.length} unit(s), open first, oldest first` : `${commits.length} unit(s) committed by ${person}`;
  document.getElementById('accCommitEmpty').style.display = commits.length ? 'none' : 'block';
  document.getElementById('accCommitBody').innerHTML = commits.map((x) => {
    const u = x.unit;
    const who = x.by ? `<strong>${escapeHtml(x.by)}</strong>` : '<span class="muted">Not recorded</span>';
    const when = x.at ? `<div class="mono" style="font-size:11.5px;">${escapeHtml(shortWhen(x.at))}</div><div class="muted" style="font-size:11px;">${escapeHtml(ago(x.at))}</div>` : '<span class="muted">—</span>';
    if (!u) return `<tr class="acc-cleared"><td class="mono"><strong>${escapeHtml(x.id)}</strong></td><td>${who}</td><td>${when}</td><td>${statusBadge(x.status)}</td><td colspan="3" class="muted">No longer on the trail-only report</td><td class="defect-cell">${x.note ? `<div style="color:var(--blue-ink);font-weight:600;">Shift Note: ${escapeHtml(x.note)}</div>` : ''}<button type="button" class="inline-act-btn" data-acc-release="${escapeHtml(x.id)}">Release commitment</button></td></tr>`;
    return `<tr data-unit-id="${escapeHtml(u.id)}" class="${x.status === 'OPEN' && u.isFraOverdue ? 'row-fra' : ''}"><td class="mono"><strong>${escapeHtml(u.id)}</strong><br><span class="row-edit-link">Edit ▸</span></td><td>${who}</td><td>${when}</td><td>${statusBadge(x.status)}${streakChip(missStreak(appState.commitmentChecks, u.id))}</td><td>${planCell(u)}</td><td>${locCell(u)}</td><td class="num">${u.trailOnlyHours.toLocaleString()}h</td><td class="defect-cell"><div>${escapeHtml(u.notification)}</div>${x.note ? `<div style="font-size:11.5px;margin-top:3px;color:var(--blue-ink);font-weight:600;">Shift Note: ${escapeHtml(x.note)}</div>` : ''}</td></tr>`;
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
