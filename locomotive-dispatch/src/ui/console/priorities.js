/**
 * ★ Priorities (right panel, beside the hub queue): the ranked actions from core/priorities.js with a
 * one-click best fix, a desk filter, links into the Captive Plan editor, and attention badges on the map.
 * Fixes go through the app's own events and action-plan store, so they are saved and handed off like
 * any other change.
 */
import L from 'leaflet';
import { TIERS, buildPriorities, planEditLines, placeName } from '../../core/priorities.js';
import { esc, escAttr } from '../../core/html.js';
import { $, byId } from '../dom.js';
import { app, on, emit } from '../state.js';
import { map } from '../map/mapView.js';
import { showView, locateStation, locateDead } from '../views/navigation.js';
import { openPlanLocation } from '../views/planView.js';
import { loadDesk, saveDesk, loadPane, savePane, loadBadges, saveBadges } from '../shiftStore.js';

const TIER_RANK = { now: 0, today: 1, ahead: 2 };
const SHOWN = { now: 15, today: 15, ahead: 10 };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

let panel = null, switchBar = null, badgeLayer = null, badgeToggle = null;
let items = [];
let desk = { region: '', hub: '' };
let tierFilter = '';
let openForm = null;                   // { id, type: 'fix' | 'note' }
let showAll = {};

export const place = (k) => placeName(app.stationsByKey, k);
export const hubOf = (id) => (app.hubModel && app.hubModel.byId[id]) || null;
export const hubName = (id) => (hubOf(id) ? hubOf(id).name : id || '');
export const getDesk = () => desk;
export const deskLabel = () => (desk.hub ? hubName(desk.hub) : desk.region || 'whole network');

/** Priorities for the current data, plans and moves. */
export function currentPriorities() {
  return buildPriorities(app.hubModel, {
    stationsByKey: app.stationsByKey, locoIndex: app.locoIndex, retask: app.retask, dead: app.data.dead || [],
    store: app.store, deadheads: app.deadheads, assignments: app.assignments,
  });
}
export const currentPlanEdits = () => (app.planEdited ? planEditLines(app.reference.plan, app.plan) : []);

const inDesk = (x) => {
  if (desk.hub) return x.hub === desk.hub || x.hub2 === desk.hub;
  if (desk.region) return [x.hub, x.hub2].some((id) => hubOf(id) && hubOf(id).region === desk.region);
  return true;
};

export function initPriorities() {
  const right = byId('right');
  if (!right) return;
  desk = loadDesk();
  switchBar = document.createElement('div');
  switchBar.className = 'px-switch';
  switchBar.innerHTML = '<button type="button" data-px-pane="prio" title="Every action ranked, with the best fix for each">★ Priorities <span class="b" id="c-prio">0</span></button>' +
    '<button type="button" data-px-pane="queue" title="Actions grouped by region and hub">Queue by hub</button>';
  right.insertBefore(switchBar, right.querySelector('.qhead'));
  panel = document.createElement('div');
  panel.id = 'prio';
  right.appendChild(panel);
  switchBar.addEventListener('click', (e) => { const b = e.target.closest('[data-px-pane]'); if (b) setPane(b.dataset.pxPane); });
  panel.addEventListener('click', onClick);
  panel.addEventListener('change', onChange);
  setPane(loadPane());
  const redraw = () => { if (app.hubModel) renderPriorities(); };
  on('data', redraw); on('plans', redraw); on('assign', redraw); on('plan', redraw); on('turnover', redraw);
}

export function setPane(p) {
  savePane(p);
  byId('right').classList.toggle('px-on', p === 'prio');
  switchBar.querySelectorAll('[data-px-pane]').forEach((b) => b.classList.toggle('on', b.dataset.pxPane === p));
}

/** Filter the panel to one hub (from a map badge or elsewhere). */
export function focusHub(id) {
  const h = hubOf(id);
  desk = { region: h ? h.region : '', hub: id };
  saveDesk(desk);
  setPane('prio');
  renderPriorities();
}

/* ---------------------------------------------------------------- rendering */

function fixButton(x) {
  if (x.state === 'done') return '<button type="button" class="px-btn" data-a="reopen">Reopen</button>';
  switch (x.fix.kind) {
    case 'cover': return `<button type="button" class="px-btn pri" data-a="fix">Deadhead ${plural(x.fix.picks.length, 'unit')}…</button>`;
    case 'assign': return `<button type="button" class="px-btn pri" data-a="fix">Assign ${esc(x.loco)}</button>`;
    case 'swap': return '<button type="button" class="px-btn pri" data-a="fix">Plan swap…</button>';
    default: return '<button type="button" class="px-btn pri" data-a="note">Log plan…</button>';
  }
}

function formHtml(x) {
  if (!openForm || openForm.id !== x.id) return '';
  if (openForm.type === 'fix') {
    return `<div class="px-form" data-form="fix">
      <div class="px-muted">Saved as manual deadheads: these units count at ${esc(place(x.k))}.</div>
      ${x.fix.picks.map((p) => `<label><input type="checkbox" name="u" value="${escAttr(p.loco)}" checked> <b>${esc(p.loco)}</b> ${esc(p.model)} · from ${esc(place(p.from))}${p.km != null ? ` · ${p.km} km` : ''}</label>`).join('')}
      <div class="px-row"><input type="text" name="eta" placeholder="ETA (e.g. 12/07 14:00)"><input type="text" name="note" placeholder="Train / note"></div>
      <div class="px-row"><button type="button" class="px-btn pri" data-a="confirm">Save deadhead</button><button type="button" class="px-btn ghost" data-a="cancel">Cancel</button></div>
    </div>`;
  }
  return `<div class="px-form" data-form="note">
    <textarea name="note" rows="2" placeholder="What's the plan? e.g. on train A461, ETA 14:00">${esc(x.note)}</textarea>
    <div class="px-row"><button type="button" class="px-btn pri" data-a="savenote">Save</button><button type="button" class="px-btn" data-a="savedone">Save &amp; mark done</button><button type="button" class="px-btn ghost" data-a="cancel">Cancel</button></div>
  </div>`;
}

function cardHtml(x) {
  const h = hubOf(x.hub);
  const st = x.state ? `<span class="px-st ${x.state}">${x.state === 'done' ? '✓ done' : 'planned'}</span>` : '';
  return `<div class="px-card t-${x.tier}${x.state === 'done' ? ' is-done' : ''}" data-id="${escAttr(x.id)}">
    <div class="px-top"><span class="px-kind">${x.label}</span><span>${esc(h ? `${h.name} · ${h.region}` : '')}</span>${st}</div>
    <div class="px-title" data-a="map" title="Show on map">${esc(x.title)}</div>
    <div class="px-why">${esc(x.why)}</div>
    <div class="px-fix${x.fix.warn ? ' warn' : ''}"><b>Best fix</b>${esc(x.fix.text)}</div>
    ${x.note ? `<div class="px-note">“${esc(x.note)}”</div>` : ''}
    <div class="px-acts">${fixButton(x)}
      <button type="button" class="px-btn" data-a="map">Map</button>
      ${x.k ? '<button type="button" class="px-btn" data-a="plan" title="Open this location in the Captive Plan editor">Adjust plan</button>' : ''}
      ${x.fix.kind !== 'note' && x.state !== 'done' ? '<button type="button" class="px-btn" data-a="note">Note</button>' : ''}
      ${x.state !== 'done' ? '<button type="button" class="px-btn ghost" data-a="done" title="Mark handled">✓ Done</button>' : ''}
    </div>${formHtml(x)}
  </div>`;
}

export function renderPriorities() {
  if (!panel || !app.hubModel) return;
  if (openForm && panel.contains(document.activeElement) && document.activeElement.matches('input, textarea')) return;
  items = currentPriorities();
  const mine = items.filter(inDesk);
  const open = mine.filter((x) => x.state !== 'done');
  const n = { now: 0, today: 0, ahead: 0, done: mine.length - open.length };
  open.forEach((x) => { n[x.tier]++; });
  byId('c-prio').textContent = n.now + n.today;
  const hubs = app.hubModel.hubs.filter((h) => !desk.region || h.region === desk.region);
  const edits = currentPlanEdits();
  const rehomes = app.planEdited && app.plan.meta && app.plan.meta.base2home_overrides ? Object.keys(app.plan.meta.base2home_overrides).length : 0;

  let html = `<div id="px-inbox"></div>
    <div class="px-desk"><span class="lbl">My desk</span>
      <button type="button" class="px-chip${!desk.region && !desk.hub ? ' on' : ''}" data-desk="">Network</button>
      ${['East', 'West', 'South'].map((r) => `<button type="button" class="px-chip${desk.region === r && !desk.hub ? ' on' : ''}" data-desk="${r}">${r}</button>`).join('')}
      <select data-deskhub aria-label="Hub"><option value="">All hubs</option>${hubs.map((h) => `<option value="${escAttr(h.id)}"${desk.hub === h.id ? ' selected' : ''}>${esc(h.name)}</option>`).join('')}</select>
    </div>
    <div class="px-tiles">${[...TIERS, { id: 'done', label: 'Done' }].map((t) => `<button type="button" class="px-tile t-${t.id}${tierFilter === t.id ? ' on' : ''}" data-tier="${t.id}"><b>${n[t.id]}</b><span>${t.label}</span></button>`).join('')}</div>`;
  const groups = tierFilter === 'done' ? [{ id: 'done', label: 'Done', blurb: 'Reopen to undo' }] : TIERS.filter((t) => !tierFilter || t.id === tierFilter);
  groups.forEach((t) => {
    const list = t.id === 'done' ? mine.filter((x) => x.state === 'done') : open.filter((x) => x.tier === t.id);
    if (!list.length) return;
    const lim = showAll[t.id] ? list.length : SHOWN[t.id] || list.length;
    html += `<div class="px-h t-${t.id}">${t.label} · ${list.length}<small>${t.blurb}</small></div>` + list.slice(0, lim).map(cardHtml).join('');
    if (list.length > lim) html += `<button type="button" class="px-btn px-more" data-more="${t.id}">Show ${list.length - lim} more</button>`;
  });
  if (!open.length && tierFilter !== 'done') html += '<div class="px-h t-done">Nothing needs you on this desk</div>';
  html += `<details class="px-edits"><summary>Captive plan edits in effect · ${edits.length}${rehomes ? ` · ${plural(rehomes, 'train re-homing')}` : ''}</summary>
    ${edits.length ? `<ul>${edits.map((e) => `<li><button type="button" class="px-link" data-plank="${escAttr(e.k)}">${esc(place(e.k))}</button> ${esc(e.text)}</li>`).join('')}</ul>`
      : '<p class="px-why">Using the built-in plan. Use “Adjust plan” on a card, or the Captive Plan tab, to change a location’s requirement.</p>'}</details>`;
  const right = byId('right'), y = right.scrollTop;
  panel.innerHTML = html;
  right.scrollTop = y;
  emit('priorities', panel.querySelector('#px-inbox'));
  renderBadges(open);
}

/* ---------------------------------------------------------------- actions */

const fire = (name, detail) => document.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
function setPlan(id, text, done = null) {
  if (text) app.store.set(id, text); else app.store.remove(id);
  if (done === true) app.store.set(id + ':done', '1');
  if (done === false) app.store.remove(id + ':done');
  emit('plans');
}
function focus(x) {
  if (x.kind === 'dead') return locateDead(x.loco);
  if (x.k) return locateStation(x.k);
  const a = hubOf(x.hub2), b = hubOf(x.hub);
  showView('console');
  if (map && b) setTimeout(() => (a ? map.flyToBounds([[a.lat, a.lng], [b.lat, b.lng]], { padding: [80, 80], duration: 0.8 }) : map.flyTo([b.lat, b.lng], 6)), 120);
}

function applyFix(x, card) {
  if (x.fix.kind === 'cover') {
    const form = card.querySelector('[data-form=fix]');
    const locos = [...form.querySelectorAll('input[name=u]:checked')].map((i) => i.value);
    if (!locos.length) return false;
    const eta = form.querySelector('[name=eta]').value.trim(), note = form.querySelector('[name=note]').value.trim();
    setPlan(x.id, `Deadhead ${locos.join(', ')} → ${place(x.k)}${eta ? ` (ETA ${eta})` : ''}${note ? ` · ${note}` : ''}`);
    fire('dispatch:deadhead', { action: 'add', locos, to: x.k, eta, note: note || `Cover ${place(x.k)} short`, station: null });
    return true;
  }
  if (x.fix.kind === 'assign') {
    setPlan(x.id, `Assigned ${x.loco} to ${place(x.k)}`, true);
    fire('dispatch:assign', { loco: x.loco, k: x.k, note: 'Re-task from Priorities', station: null });
    return true;
  }
  if (x.fix.kind === 'swap') {
    showView('console');
    fire('dispatch:swap', { action: 'new', point: x.k, units: [x.loco] });
    return true;
  }
  return false;
}

function onClick(e) {
  const t = e.target;
  const d = t.closest('[data-desk]');
  if (d) { desk = { region: d.dataset.desk, hub: '' }; saveDesk(desk); return renderPriorities(); }
  const tier = t.closest('[data-tier]');
  if (tier) { tierFilter = tierFilter === tier.dataset.tier ? '' : tier.dataset.tier; return renderPriorities(); }
  const more = t.closest('[data-more]');
  if (more) { showAll[more.dataset.more] = true; return renderPriorities(); }
  const pk = t.closest('[data-plank]');
  if (pk) return openPlanLocation(pk.dataset.plank);
  const a = t.closest('[data-a]');
  const card = a && a.closest('.px-card');
  const x = card && items.find((i) => i.id === card.dataset.id);
  if (!x) return;
  switch (a.dataset.a) {
    case 'map': return focus(x);
    case 'plan': return openPlanLocation(x.k);
    case 'fix':
      if (x.fix.kind === 'cover') { openForm = { id: x.id, type: 'fix' }; return renderPriorities(); }
      applyFix(x, card);
      return;
    case 'confirm': if (applyFix(x, card)) { openForm = null; renderPriorities(); } return;
    case 'note': {
      openForm = { id: x.id, type: 'note' }; renderPriorities();
      const ta = panel.querySelector('.px-form textarea'); if (ta) ta.focus();
      return;
    }
    case 'cancel': openForm = null; return renderPriorities();
    case 'savenote': case 'savedone': {
      const v = card.querySelector('[data-form=note] textarea').value.trim();
      openForm = null;
      document.activeElement.blur();
      return setPlan(x.id, v || (a.dataset.a === 'savedone' ? 'Handled' : ''), a.dataset.a === 'savedone' ? true : null);
    }
    case 'done': return setPlan(x.id, x.note || 'Handled', true);
    case 'reopen': return setPlan(x.id, x.note, false);
    default:
  }
}

function onChange(e) {
  if (!e.target.matches('[data-deskhub]')) return;
  desk = { region: desk.region, hub: e.target.value };
  saveDesk(desk);
  renderPriorities();
  const h = hubOf(desk.hub);
  if (h && map) {
    const pts = h.stations.map((k) => app.stationsByKey[k]).filter((s) => s && s.lat != null).map((s) => [s.lat, s.lng]);
    if (pts.length) map.flyToBounds(pts, { padding: [40, 40], duration: 0.8 });
  }
}

/* ---------------------------------------------------------------- map attention */

function renderBadges(open) {
  if (!map) return;
  if (!badgeLayer) {
    badgeLayer = L.layerGroup();
    badgeToggle = document.createElement('button');
    badgeToggle.type = 'button';
    badgeToggle.className = 'px-maptog';
    badgeToggle.addEventListener('click', () => { saveBadges(!loadBadges()); renderPriorities(); });
    ($('#mapwrap') || map.getContainer()).appendChild(badgeToggle);
  }
  const on_ = loadBadges();
  badgeToggle.textContent = `★ Attention on map: ${on_ ? 'on' : 'off'}`;
  badgeToggle.setAttribute('aria-pressed', String(on_));
  badgeLayer.clearLayers();
  if (!on_) { map.removeLayer(badgeLayer); return; }
  if (!map.hasLayer(badgeLayer)) badgeLayer.addTo(map);
  const perHub = {};
  open.forEach((x) => {
    const h = (perHub[x.hub] = perHub[x.hub] || { n: 0, tier: 'ahead' });
    h.n++;
    if (TIER_RANK[x.tier] < TIER_RANK[h.tier]) h.tier = x.tier;
  });
  Object.entries(perHub).forEach(([id, v]) => {
    const h = hubOf(id);
    if (!h || h.lat == null) return;
    const m = L.marker([h.lat, h.lng], {
      icon: L.divIcon({ className: '', html: `<div class="px-hb t-${v.tier}" data-hub="${escAttr(id)}" title="${escAttr(`${h.name}: ${v.n} open`)}"><b>${v.n}</b><span>${esc(h.name)}</span></div>`, iconSize: null }),
      zIndexOffset: 2000, riseOnHover: true, keyboard: false,
    });
    m.on('click', () => focusHub(id));
    badgeLayer.addLayer(m);
  });
  const seen = new Set();
  open.filter((x) => x.tier === 'now' && x.k && !seen.has(x.k) && seen.add(x.k)).forEach((x) => {
    const s = app.stationsByKey[x.k];
    if (s && s.lat != null) badgeLayer.addLayer(L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', html: '<div class="px-pulse"></div>', iconSize: null }), interactive: false, keyboard: false }));
  });
}
