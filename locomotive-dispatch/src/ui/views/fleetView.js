/** Fleet view: low/mid-HP status partition with drill-down unit lists. */
import { esc } from '../../core/html.js';
import { fleetBreakdown, FLEET_CATEGORIES, FLEET_OVERLAYS } from '../../core/fleet.js';
import { $$, byId, downloadText } from '../dom.js';
import { csvCellMinimal } from '../../core/csv.js';
import { app } from '../state.js';
import { setAssignment, clearAssignments, cancelDeadhead, dissolveConsist, commitOpsNow as clearOpsKind } from '../app.js';
import { showView } from './navigation.js';
import { swapSummary } from '../../core/swaps.js';
import { deleteSwap } from '../app.js';
import { openSwapEditor } from '../swapEditor.js';
import { changeLogHtml, wireChangeLog } from '../changeLog.js';
import { savedWhere } from '../sharedState.js';
import { hosted } from '../snapshotStore.js';

let drill = {}, shopName = {};

export function buildFleetView() {
  const box = byId('fleetbox');
  if (!box || !(app.data && app.data.fleet)) return;
  const b = fleetBreakdown(app.data, app.locoIndex);
  drill = b.drill;
  shopName = {};
  (app.data.shops || []).forEach((sh) => { shopName[sh.code] = sh.name; });
  const row = (m, n) => {
    const pct = b.total ? Math.round((n / b.total) * 100) : 0, bw = Math.min(100, Math.round((n / b.maxCategory) * 100));
    return '<div class="fl-row ' + (m.cls || '') + '" data-fcat="' + m.k + '">' +
      '<span class="dot" style="background:' + m.c + '"></span>' +
      '<span class="lbl">' + m.l + '<span class="rule">' + m.rule + '</span></span>' +
      '<span class="bar"><i style="width:' + bw + '%;background:' + m.c + '"></i></span>' +
      '<span class="n">' + n + '</span><span class="pct">' + pct + '%</span></div>';
  };
  box.innerHTML = '<div class="fl-head"><h3>Low/mid-HP fleet breakdown</h3>' +
    '<span class="fl-sub">HHP &amp; slugs excluded · ' + esc((app.data.meta && app.data.meta.snapshot) || '') + '</span>' +
    '<span class="fl-tot"><b>' + b.total + '</b>units</span></div><div class="fl-grid">' +
    FLEET_CATEGORIES.map((m) => row(m, b.counts[m.k])).join('') +
    '<div class="fl-sep">Availability · overlays, not summed into the partition above</div>' +
    FLEET_OVERLAYS.map((m) => row(m, b.counts[m.k])).join('') +
    '</div><div class="fl-detail" id="fl-detail"></div>';
  $$('.fl-row', box).forEach((r) => r.addEventListener('click', () => toggleDrill(r.dataset.fcat, r)));
  box.insertAdjacentHTML('afterbegin', assignmentsHtml() + swapsHtml() + deadheadsHtml() + consistsHtml() + changeLogHtml());
  wireAssignments(box);
  wireOps(box);
  wireChangeLog(box);
}

/* ------------------------------------------------------------------ swap plans */
function swapRows() {
  return (app.swaps || []).map((w) => {
    const sum = swapSummary(w, app.data), hub = app.hubModel && app.hubModel.byId[w.hub];
    return { id: w.id, hub: hub ? hub.name : w.hub, point: stationName(w.point), base: stationName(w.base),
      toHub: w.toHub.join(' + '), toPoint: w.toPoint.join(' + '), net: sum.net > 0 ? '+' + sum.net : String(sum.net),
      eta: w.eta || '', warnings: sum.warnings.join('; '), note: w.note || '' };
  });
}
function swapsHtml() {
  const rows = swapRows();
  return '<div class="asg-panel' + (rows.length ? '' : ' empty-panel') + '" data-ops="sw"><div class="fl-head"><h3>Swap plans</h3><span class="fl-sub">hub ↔ line point exchanges · units due for inspection go to the shop, fit units come back</span>' +
    '<span class="asg-actions"><button class="actexport" data-ops-act="new">+ New swap plan</button>' + (rows.length ? '<button class="actexport" data-ops-act="export">Export CSV</button><button class="actexport" data-ops-act="clear">Cancel all</button>' : '') + '</span></div>' +
    (rows.length ? '<table class="asg-tbl"><thead><tr><th>Plan</th><th>Hub</th><th>Line point</th><th>Line point → shop</th><th>Shop → line point</th><th>Net</th><th>ETA</th><th>Warnings</th><th></th></tr></thead><tbody>' +
    rows.map((r) => `<tr><td><b>${esc(r.id)}</b></td><td>${esc(r.hub)}<div class="dim">${esc(r.base)}</div></td><td>${esc(r.point)}</td><td>${esc(r.toHub || '—')}</td><td>${esc(r.toPoint || '—')}</td>` +
      `<td class="${+r.net < 0 ? 'neg' : +r.net > 0 ? 'pos' : ''}">${esc(r.net)}</td><td>${esc(r.eta)}</td><td class="${r.warnings ? 'neg' : 'dim'}">${esc(r.warnings || '—')}</td>` +
      `<td><button class="asg-btn" data-sw-edit="${esc(r.id)}">Edit</button> <button class="asg-btn ghost" data-sw-undo="${esc(r.id)}">Cancel</button></td></tr>`).join('') +
    '</tbody></table>' : '') + '</div>';
}

/* ------------------------------------------------------------------ deadheads + consists */
const csvOf = (head, rows, cols) => [head.join(',')].concat(rows.map((r) => cols.map((c) => csvCellMinimal(r[c])).join(','))).join('\n');

function deadheadRows() {
  return Object.entries(app.deadheads || {}).sort((a, b) => (b[1].at || '').localeCompare(a[1].at || '')).map(([loco, d]) => {
    const f = app.locoIndex[loco] || {};
    return { loco, model: f.model || '', status: f.op ? `${f.op} · ${f.desig}` : 'not in snapshot', from: f.loc || '', to: stationName(d.to),
      eta: d.eta || '', note: d.note || '', when: (d.at || '').slice(0, 16).replace('T', ' ') };
  });
}
function consistRows() {
  return (app.consists || []).map((c) => {
    const st = app.stationsByKey[c.k];
    const sum = st && (st.consists || []).find((x) => x.id === c.id);
    return { id: c.id, name: c.name || c.id, at: stationName(c.k), job: c.job || '', units: c.units.join(' + '),
      hp: sum ? '≈' + sum.hp.toLocaleString() : '', warnings: sum ? sum.warnings.join('; ') : '', note: c.note || '' };
  });
}

function deadheadsHtml() {
  const rows = deadheadRows();
  if (!rows.length) return '';
  return '<div class="asg-panel" data-ops="dh"><div class="fl-head"><h3>Planned deadheads</h3><span class="fl-sub">units moved in this console · they count at their destination</span>' +
    '<span class="asg-actions"><button class="actexport" data-ops-act="export">Export CSV</button><button class="actexport" data-ops-act="clear">Cancel all</button></span></div>' +
    '<table class="asg-tbl"><thead><tr><th>Loco</th><th>Model</th><th>Status</th><th>From</th><th>To</th><th>ETA</th><th>Note</th><th>Set</th><th></th></tr></thead><tbody>' +
    rows.map((r) => `<tr><td><b>${esc(r.loco)}</b></td><td>${esc(r.model)}</td><td>${esc(r.status)}</td><td>${esc(r.from)}</td><td>${esc(r.to)}</td>` +
      `<td>${esc(r.eta)}</td><td class="dim">${esc(r.note)}</td><td class="dim">${esc(r.when)}</td><td><button class="asg-btn" data-dh-undo="${esc(r.loco)}">Cancel</button></td></tr>`).join('') +
    '</tbody></table></div>';
}

function consistsHtml() {
  const rows = consistRows();
  if (!rows.length) return '';
  return '<div class="asg-panel" data-ops="cs"><div class="fl-head"><h3>Consists</h3><span class="fl-sub">built in this console · lead unit first · HP approximate</span>' +
    '<span class="asg-actions"><button class="actexport" data-ops-act="export">Export CSV</button><button class="actexport" data-ops-act="clear">Dissolve all</button></span></div>' +
    '<table class="asg-tbl"><thead><tr><th>Consist</th><th>Terminal</th><th>Job</th><th>Units (lead first)</th><th>HP</th><th>Warnings</th><th></th></tr></thead><tbody>' +
    rows.map((r) => `<tr><td><b>${esc(r.name)}</b></td><td>${esc(r.at)}</td><td class="dim">${esc(r.job || '—')}</td><td>${esc(r.units)}</td><td>${esc(r.hp)}</td>` +
      `<td class="${r.warnings ? 'neg' : 'dim'}">${esc(r.warnings || '—')}</td><td><button class="asg-btn" data-cs-undo="${esc(r.id)}">Dissolve</button></td></tr>`).join('') +
    '</tbody></table></div>';
}

function wireOps(box) {
  box.querySelectorAll('[data-ops]').forEach((panel) => panel.addEventListener('click', (e) => {
    const dh = e.target.closest('[data-dh-undo]'), cs = e.target.closest('[data-cs-undo]'), act = e.target.closest('[data-ops-act]');
    const swEdit = e.target.closest('[data-sw-edit]'), swUndo = e.target.closest('[data-sw-undo]');
    if (swEdit) { openSwapEditor({ id: swEdit.dataset.swEdit }); return; }
    if (swUndo) { deleteSwap(swUndo.dataset.swUndo); showView('fleet'); return; }
    if (panel.dataset.ops === 'sw' && act) {
      const snap = (app.data.meta && app.data.meta.snapshot) || 'export';
      if (act.dataset.opsAct === 'new') openSwapEditor({});
      else if (act.dataset.opsAct === 'export') downloadText(csvOf(['Plan', 'Hub', 'Hub terminal', 'Line point', 'Line point to shop', 'Shop to line point', 'Net at line point', 'ETA', 'Warnings', 'Note'], swapRows(),
        ['id', 'hub', 'base', 'line point', 'toHub', 'toPoint', 'net', 'eta', 'warnings', 'note']), `swap_plans_${snap}.csv`);
      else if (act.dataset.opsAct === 'clear' && confirm('Cancel all swap plans?')) { app.swaps.splice(0); clearOpsKind(); showView('fleet'); }
      return;
    }
    if (dh) { cancelDeadhead(dh.dataset.dhUndo); showView('fleet'); return; }
    if (cs) { dissolveConsist(cs.dataset.csUndo); showView('fleet'); return; }
    if (!act) return;
    const isDh = panel.dataset.ops === 'dh', snap = (app.data.meta && app.data.meta.snapshot) || 'export';
    if (act.dataset.opsAct === 'export') {
      downloadText(isDh
        ? csvOf(['Loco', 'Model', 'Status', 'From', 'To', 'ETA', 'Note', 'Set'], deadheadRows(), ['loco', 'model', 'status', 'from', 'to', 'eta', 'note', 'when'])
        : csvOf(['Consist', 'Terminal', 'Job', 'Units (lead first)', 'HP (approx)', 'Warnings', 'Note'], consistRows(), ['name', 'at', 'job', 'units', 'hp', 'warnings', 'note']),
      `${isDh ? 'planned_deadheads' : 'consists'}_${snap}.csv`);
    } else if (act.dataset.opsAct === 'clear' && confirm(isDh ? 'Cancel all planned deadheads?' : 'Dissolve all consists?')) {
      if (isDh) Object.keys(app.deadheads).forEach((l) => delete app.deadheads[l]);
      else app.consists.splice(0);
      clearOpsKind(); showView('fleet');
    }
  }));
}

/* ------------------------------------------------------------------ manual assignments */
const stationName = (k) => (k ? (app.stationsByKey[k] ? `${app.stationsByKey[k].station} ${app.stationsByKey[k].state}` : k) : '');

function assignmentRows() {
  return Object.entries(app.assignments || {}).sort((a, b) => (b[1].at || '').localeCompare(a[1].at || '')).map(([loco, v]) => {
    const f = app.locoIndex[loco] || {};
    const counts = !!f.op && f.desig === 'Available' && !f.hhp;
    return { loco, model: f.model || '', status: f.op ? `${f.op} · ${f.desig}` : 'not in snapshot', at: f.loc || '',
      to: v.k === '' ? 'released' : stationName(v.k), counts: v.k === '' ? '' : counts ? 'yes' : 'no',
      note: v.note || '', when: (v.at || '').slice(0, 16).replace('T', ' ') };
  });
}

function assignmentsHtml() {
  const rows = assignmentRows();
  if (!rows.length) {
    return '<div class="asg-panel empty-panel"><div class="fl-head"><h3>Manual assignments</h3><span class="fl-sub">none — open a terminal on the map and use its <b>Assign</b> tab to assign or release units</span></div></div>';
  }
  return '<div class="asg-panel"><div class="fl-head"><h3>Manual assignments</h3>' +
    '<span class="fl-sub">dispatcher overrides of the train-based home · ' + savedWhere() + '</span>' +
    '<span class="asg-actions"><button class="actexport" data-asg-act="export">Export CSV</button><button class="actexport" data-asg-act="clear">Clear all</button></span></div>' +
    '<table class="asg-tbl"><thead><tr><th>Loco</th><th>Model</th><th>Status</th><th>Now at</th><th>Assigned to</th><th>Counts</th><th>Note</th><th>Set</th><th></th></tr></thead><tbody>' +
    rows.map((r) => `<tr><td><b>${esc(r.loco)}</b></td><td>${esc(r.model)}</td><td>${esc(r.status)}</td><td>${esc(r.at)}</td>` +
      `<td>${r.to === 'released' ? '<span class="asg-tag">released</span>' : esc(r.to)}</td>` +
      `<td>${r.counts === 'yes' ? '<span class="pos">yes</span>' : r.counts === 'no' ? '<span class="neg" title="Only Available units under 4000 hp count">no</span>' : '—'}</td>` +
      `<td class="dim">${esc(r.note)}</td><td class="dim">${esc(r.when)}</td>` +
      `<td><button class="asg-btn" data-asg-undo="${esc(r.loco)}">Undo</button></td></tr>`).join('') +
    '</tbody></table></div>';
}

function wireAssignments(box) {
  const panel = box.querySelector('.asg-panel');
  if (!panel) return;
  panel.addEventListener('click', (e) => {
    const undo = e.target.closest('[data-asg-undo]');
    if (undo) { setAssignment(undo.dataset.asgUndo, null); showView('fleet'); return; }
    const act = e.target.closest('[data-asg-act]');
    if (!act) return;
    if (act.dataset.asgAct === 'export') {
      const cols = ['loco', 'model', 'status', 'at', 'to', 'counts', 'note', 'when'];
      const csv = [['Loco', 'Model', 'Status', 'Now at', 'Assigned to', 'Counts', 'Note', 'Set'].join(',')]
        .concat(assignmentRows().map((r) => cols.map((c) => csvCellMinimal(r[c])).join(','))).join('\n');
      downloadText(csv, `manual_assignments_${(app.data.meta && app.data.meta.snapshot) || 'export'}.csv`);
    } else if (act.dataset.asgAct === 'clear' && confirm(`Remove all manual locomotive assignments${hosted() ? ' for everyone' : ' in this browser'}?`)) {
      clearAssignments(); showView('fleet');
    }
  });
}

const days = (n) => (n == null ? '—' : n + 'd');

function movementList(units, cat) {
  const etr = cat === 'dit';
  const rows = units.slice().sort((a, b) => (b.sinceD || 0) - (a.sinceD || 0)).map((u) => {
    const planned = etr
      ? (u.shop ? esc(shopName[u.shop] || u.shop) : u.dest ? esc(u.dest) : '<span class="u-dim">no shop assigned</span>')
      : (u.dest ? esc(u.dest) : '<span class="u-dim">—</span>');
    return '<div class="fl-urow"><span class="ul">' + esc(u.loco) + '</span><span class="um">' + esc(u.model) + '</span>' +
      '<span class="uf">' + esc(u.loc || '—') + '</span><span class="us">' + days(u.sinceD) + '</span>' +
      '<span class="up">→ ' + planned + '</span>' + (etr ? '<span class="ue">' + (u.etr ? esc(u.etr) : '—') + '</span>' : '') + '</div>';
  }).join('');
  return '<div class="fl-list' + (etr ? ' etr' : '') + '"><div class="fl-urow head">' +
    '<span class="ul">Loco</span><span class="um">Model</span><span class="uf">Now at</span><span class="us">In status</span><span class="up">Planned to</span>' +
    (etr ? '<span class="ue">ETR</span>' : '') + '</div>' + rows + '</div>';
}

function overdueList(units) {
  const rows = units.slice().sort((a, b) => a.days - b.days).map((u) =>
    '<div class="fl-urow ov"><span class="ul">' + esc(u.loco) + '</span><span class="um">' + esc(u.model) + '</span>' +
    '<span class="uf">' + esc(u.loc || '—') + '</span><span class="us od">' + -u.days + 'd overdue</span>' +
    '<span class="up">' + esc(u.insp || 'inspection') + '</span></div>').join('');
  return '<div class="fl-list ov"><div class="fl-urow head ov"><span class="ul">Loco</span><span class="um">Model</span><span class="uf">Location</span><span class="us">Overdue</span><span class="up">Inspection</span></div>' + rows + '</div>';
}

function cardsByLocation(units) {
  const byLoc = {};
  units.forEach((u) => { const L = u.loc || '—'; (byLoc[L] = byLoc[L] || []).push(u); });
  return '<div class="kd-grid">' + Object.keys(byLoc).sort((a, b) => byLoc[b].length - byLoc[a].length).map((L) => {
    const tags = byLoc[L].map((u) => '<span class="ltag' + (u.road ? ' road' : '') + '">' + esc(u.loco) + ' <span style="color:var(--faint2)">' + esc(u.model) + '</span></span>').join('');
    return '<div class="kd-card"><div class="loc">' + esc(L) + '<span class="st">' + byLoc[L].length + ' unit' + (byLoc[L].length > 1 ? 's' : '') + '</span></div><div class="locos">' + tags + '</div></div>';
  }).join('') + '</div>';
}

function toggleDrill(cat, row) {
  const d = byId('fl-detail'), box = byId('fleetbox');
  if (!d || !box) return;
  const was = row.classList.contains('open');
  $$('.fl-row', box).forEach((x) => x.classList.remove('open'));
  if (was) { d.classList.remove('show'); d.innerHTML = ''; return; }
  row.classList.add('open');
  const units = drill[cat] || [];
  d.innerHTML = !units.length ? '<div class="fl-empty">No units in this category for the current snapshot.</div>'
    : cat === 'dh' || cat === 'dit' ? movementList(units, cat)
      : cat === 'overdue' ? overdueList(units)
        : cardsByLocation(units);
  d.classList.add('show');
}
