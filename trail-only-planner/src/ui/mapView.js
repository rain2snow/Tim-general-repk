/**
 * Tab 7 (rebuild addition): Unit Map. Every unit drawn at its present station over the CN network lines
 * (an SVG, no map tiles, so it works offline and from disk). A circle per location, sized by unit count
 * and coloured by the most urgent group there; units on a train get a dashed line to their destination.
 * Wheel / buttons zoom, drag pans; clicking a location lists its units, and a unit opens the Inspector.
 * View settings (colour by, shop, routes, hidden groups) are per browser session, not shared.
 */
import { appState } from './state.js';
import { escapeHtml } from '../core/format.js';
import { buildUnitMap, MAP_COLOR_MODES, mapShops, project, unproject, bounds, unitGroup } from '../core/unitMap.js';
import basemap from '../../data/basemap.json';
import { SHOP_CODES } from '../core/constants.js';
import network from '../../data/cn-network-lite.json';
import { openInspector } from './inspector.js';

const TONE = { red: 'var(--red-ink)', amber: 'var(--amber-ink)', green: 'var(--green-ink)', blue: 'var(--blue-ink)', purple: '#7B4FB8', grey: 'var(--muted)' };
const SVGNS = 'http://www.w3.org/2000/svg';
const ui = { mode: 'plan', shop: '', routes: false, hidden: new Set(), place: null, view: null, home: null, wired: false, placing: null };

// Stations a planner placed on the map (per browser). "Copy placed stations" gives the list to bake in.
const CUSTOM_KEY = 'trail-planner.station-places.v1';
let custom = null;
function loadCustom() {
  if (custom) return custom;
  try { custom = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '{}') || {}; } catch { custom = {}; }
  return custom;
}
function saveCustom() { try { localStorage.setItem(CUSTOM_KEY, JSON.stringify(custom)); } catch { /* private mode */ } }

let basePaths = null;
function basemapSvg() {
  if (basePaths) return basePaths;
  const path = (pts) => 'M' + pts.map((pt) => project(pt).join(',')).join('L') + 'Z';
  basePaths = `<g class="map-regions">${basemap.regions.map((r) => `<path class="map-region c-${r.c === 'ON' || r.c === 'QC' || r.c === 'AB' || r.c === 'BC' || r.c === 'SK' || r.c === 'MB' || r.c === 'NB' || r.c === 'NS' || r.c === 'PE' || r.c === 'NL' || r.c === 'NT' || r.c === 'NU' || r.c === 'YT' ? 'ca' : 'us'}" d="${path(r.p)}"/>`).join('')}</g><g class="map-lakes">${basemap.lakes.map((l) => `<path class="map-lake" d="${path(l)}"/>`).join('')}</g>`;
  return basePaths;
}

let netPaths = null;
function networkSvg() {
  if (netPaths) return netPaths;
  netPaths = network.lines.map((l) => `<polyline class="map-line${l.r ? ' main' : ''}${l.x ? ' rights' : ''}" points="${l.p.map((pt) => project(pt).join(',')).join(' ')}"/>`).join('');
  return netPaths;
}

const radius = (n) => 7 + Math.sqrt(n) * 4.5;
/** Map units per screen pixel, so circles and labels keep their size on screen at any zoom. */
function scale(svg) {
  const b = svg.getBoundingClientRect();
  if (!b.width || !b.height) return ui.home ? ui.home[2] / 1000 : 1;
  return Math.max(ui.view[2] / b.width, ui.view[3] / b.height);
}

function setView(v) {
  ui.view = v;
  const svg = document.getElementById('unitMapSvg');
  if (!svg) return;
  svg.setAttribute('viewBox', v.join(' '));
  const k = scale(svg);
  svg.style.setProperty('--k', String(k));
  svg.querySelectorAll('[data-r]').forEach((c) => c.setAttribute('r', String(Number(c.getAttribute('data-r')) * k)));
  svg.querySelectorAll('[data-fs]').forEach((t) => t.setAttribute('font-size', String(Number(t.getAttribute('data-fs')) * k)));
  svg.querySelectorAll('[data-dy]').forEach((t) => t.setAttribute('dy', String(Number(t.getAttribute('data-dy')) * k)));
}

function zoomAt(f, cx, cy) {
  const [x, y, w, h] = ui.view, nw = Math.min(ui.home[2] * 1.5, Math.max(ui.home[2] / 40, w * f)), r = nw / w;
  setView([cx - (cx - x) * r, cy - (cy - y) * r, w * r, h * r]);
}

function wire(root) {
  if (ui.wired) return;
  ui.wired = true;
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'mapColorBy') { ui.mode = t.value; ui.hidden = new Set(); ui.place = null; renderMapView(); }
    else if (t.id === 'mapShop') { ui.shop = t.value; ui.place = null; ui.home = null; renderMapView(); }
    else if (t.id === 'mapRoutes') { ui.routes = t.checked; renderMapView(); }
  });
  root.addEventListener('click', (e) => {
    const pl = e.target.closest('[data-map-place-station]');
    if (pl) { ui.placing = pl.getAttribute('data-map-place-station'); renderMapView(); return; }
    if (e.target.closest('[data-map-place-cancel]')) { ui.placing = null; renderMapView(); return; }
    const clr = e.target.closest('[data-map-unplace]');
    if (clr) { delete loadCustom()[clr.getAttribute('data-map-unplace')]; saveCustom(); renderMapView(); return; }
    if (e.target.closest('[data-map-copy-places]')) { copyPlaces(e.target.closest('[data-map-copy-places]')); return; }
    if (ui.placing && e.target.closest('#unitMapSvg') && !root.dragged) {
      const svg = e.target.closest('#unitMapSvg'), b = svg.getBoundingClientRect(), [x, y, w, h] = ui.view;
      const k = Math.max(w / b.width, h / b.height), ox = x + (w - b.width * k) / 2, oy = y + (h - b.height * k) / 2;   // xMidYMid meet
      loadCustom()[ui.placing] = unproject([ox + (e.clientX - b.left) * k, oy + (e.clientY - b.top) * k]);
      saveCustom(); ui.place = ui.placing; ui.placing = null; renderMapView(); return;
    }
    const g = e.target.closest('[data-map-group]');
    if (g) { const k = g.getAttribute('data-map-group'); if (ui.hidden.has(k)) ui.hidden.delete(k); else ui.hidden.add(k); renderMapView(); return; }
    const z = e.target.closest('[data-map-zoom]');
    if (z) { const a = z.getAttribute('data-map-zoom'); if (a === 'fit') setView(ui.home.slice()); else { const [x, y, w, h] = ui.view; zoomAt(a === 'in' ? 0.6 : 1 / 0.6, x + w / 2, y + h / 2); } return; }
    const u = e.target.closest('[data-map-unit]');
    if (u) { openInspector(u.getAttribute('data-map-unit')); return; }
    if (e.target.closest('[data-map-close]')) { ui.place = null; showPlace(); return; }
    const p = e.target.closest('[data-map-place]');
    if (p && !root.dragged) { ui.place = p.getAttribute('data-map-place'); showPlace(); }
  });
  root.addEventListener('wheel', (e) => {
    const svg = e.target.closest('#unitMapSvg');
    if (!svg) return;
    e.preventDefault();
    const b = svg.getBoundingClientRect(), [x, y, w, h] = ui.view;
    zoomAt(e.deltaY < 0 ? 0.8 : 1.25, x + (e.clientX - b.left) / b.width * w, y + (e.clientY - b.top) / b.height * h);
  }, { passive: false });
  let drag = null;
  root.addEventListener('pointerdown', (e) => {
    const svg = e.target.closest('#unitMapSvg');
    if (!svg || e.button !== 0) return;
    root.dragged = false;
    drag = { x: e.clientX, y: e.clientY, v: ui.view.slice(), b: svg.getBoundingClientRect() };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!root.dragged && Math.abs(dx) + Math.abs(dy) < 4) return;
    root.dragged = true;
    const [x, y, w, h] = drag.v;
    setView([x - dx / drag.b.width * w, y - dy / drag.b.height * h, w, h]);
  });
  window.addEventListener('pointerup', () => { drag = null; setTimeout(() => { root.dragged = false; }, 0); });
}

async function copyPlaces(btn) {
  const text = JSON.stringify(loadCustom(), null, 1);
  try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied ✓'; } catch { window.prompt('Placed stations (copy this):', text); }
}

function placeList(place) {
  if (!place) return `<div class="map-side-empty"><strong>Click a location</strong><div class="muted">to list its units. Click a unit to open it in the Inspector.</div><div class="muted" style="margin-top:8px;">Scroll to zoom, drag to move. Click a legend item to hide or show that group.</div></div>`;
  const groups = MAP_COLOR_MODES[ui.mode].groups, order = groups.map((g) => g.key);
  const units = place.units.slice().sort((a, b) => order.indexOf(unitGroup(a, ui.mode)) - order.indexOf(unitGroup(b, ui.mode)) || a.id.localeCompare(b.id));
  const rows = units.map((u) => {
    const g = groups.find((x) => x.key === unitGroup(u, ui.mode));
    return `<li><button type="button" class="map-unit" data-map-unit="${escapeHtml(u.id)}"><span class="map-dot" style="background:${TONE[g.tone]}"></span><strong class="mono">${escapeHtml(u.id)}</strong> <span class="badge">${escapeHtml(u.status || '—')}</span> <span class="muted">${escapeHtml(u.targetShop || 'no shop')}</span><div class="muted map-unit-sub">${u.train ? `On ${escapeHtml(u.train)} → ${escapeHtml(u.canonDest || '?')}` : 'In yard'} · ${escapeHtml(g.label)}</div></button></li>`;
  }).join('');
  const c = loadCustom();
  const fix = place.approx
    ? `<div class="map-place-fix"><strong>Location not on file.</strong> Shown near the middle of its province / state. <button type="button" class="btn btn-sm" data-map-place-station="${escapeHtml(place.key)}">📍 Place on map</button></div>`
    : (c[place.key] ? `<div class="map-place-fix muted">Placed by hand in this browser. <button type="button" class="btn btn-sm" data-map-place-station="${escapeHtml(place.key)}">Move</button> <button type="button" class="btn btn-sm" data-map-unplace="${escapeHtml(place.key)}">Clear</button></div>` : '');
  return `<div class="map-side-head"><strong>${escapeHtml(place.name)}</strong><span class="muted">${place.units.length} unit${place.units.length === 1 ? '' : 's'}</span><button type="button" class="btn btn-sm" data-map-close title="Close">✕</button></div>${fix}<ul class="map-unit-list">${rows}</ul>`;
}

let lastMap = null;
/** Selecting a location only updates the list and the highlight (keeps zoom and position). */
function showPlace() {
  const side = document.getElementById('mapSide');
  if (!side || !lastMap) return;
  side.innerHTML = placeList(ui.place ? lastMap.places.find((p) => p.key === ui.place) || null : null);
  document.querySelectorAll('#unitMapSvg .map-place').forEach((g) => g.classList.toggle('selected', g.getAttribute('data-map-place') === ui.place));
}

export function renderMapView() {
  const root = document.getElementById('mapView');
  if (!root) return;
  const count = document.getElementById('mapUnitCount');
  const units = appState.plannedUnits || [];
  const groupKeys = MAP_COLOR_MODES[ui.mode].groups.map((g) => g.key).filter((k) => !ui.hidden.has(k));
  const m = buildUnitMap(units, { mode: ui.mode, shop: ui.shop, groups: new Set(groupKeys), custom: loadCustom() });
  const all = buildUnitMap(units, { mode: ui.mode, shop: ui.shop, custom: loadCustom() });
  if (count) count.textContent = String(m.shown);
  lastMap = m;
  if (appState.activeView !== 'map') return;   // drawn when the tab opens
  wire(root);
  const shops = mapShops().filter((s) => !ui.shop || s.code === ui.shop);
  const fitPts = all.places.map((p) => p.pt).concat(shops.map((s) => s.pt));
  if (!ui.home) { const [x0, y0, x1, y1] = bounds(fitPts.length ? fitPts : mapShops().map((s) => s.pt), 120); ui.home = [x0, y0, x1 - x0, y1 - y0]; ui.view = ui.home.slice(); }
  const tone = Object.fromEntries(MAP_COLOR_MODES[ui.mode].groups.map((g) => [g.key, TONE[g.tone]]));
  const routes = ui.routes ? m.routes.map((r) => { const [x1, y1] = project(r.from), [x2, y2] = project(r.to); return `<line class="map-route" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${tone[r.group]}"/>`; }).join('') : '';
  const shopSvg = shops.map((s) => { const [x, y] = project(s.pt); return `<g class="map-shop"><circle cx="${x}" cy="${y}" data-r="9" r="9"/><text x="${x}" y="${y}" data-fs="13" font-size="13" data-dy="-15" dy="-15" text-anchor="middle">${escapeHtml(s.code)}</text></g>`; }).join('');
  const places = m.places.map((p) => {
    const [x, y] = project(p.pt), r = radius(p.units.length);
    return `<g class="map-place${ui.place === p.key ? ' selected' : ''}${p.approx ? ' approx' : ''}" data-map-place="${escapeHtml(p.key)}"><title>${escapeHtml(p.name)}: ${p.units.length} unit${p.units.length === 1 ? '' : 's'}</title><circle cx="${x}" cy="${y}" data-r="${r}" r="${r}" fill="${tone[p.top]}"/><text x="${x}" y="${y}" data-fs="11" font-size="11" data-dy="4" dy="4" text-anchor="middle">${p.units.length}</text></g>`;
  }).join('');
  const legend = all.legend.map((g) => `<button type="button" class="map-legend-item${ui.hidden.has(g.key) ? ' off' : ''}" data-map-group="${g.key}" title="Show / hide"><span class="map-dot" style="background:${TONE[g.tone]}"></span>${escapeHtml(g.label)} <strong>${g.count}</strong></button>`).join('');
  const selected = ui.place ? m.places.find((p) => p.key === ui.place) || null : null;
  const shopOpts = ['<option value="">All shops</option>'].concat(SHOP_CODES.map((c) => `<option value="${c}"${ui.shop === c ? ' selected' : ''}>${c}</option>`)).join('');
  const modeOpts = Object.entries(MAP_COLOR_MODES).map(([k, v]) => `<option value="${k}"${ui.mode === k ? ' selected' : ''}>${escapeHtml(v.label)}</option>`).join('');
  root.innerHTML = `<div class="map-toolbar">
<label>Colour by <select id="mapColorBy" class="select-input">${modeOpts}</select></label>
<label>Target shop <select id="mapShop" class="select-input">${shopOpts}</select></label>
<label class="map-check"><input type="checkbox" id="mapRoutes"${ui.routes ? ' checked' : ''}> Train routes to destination</label>
<span class="map-zoom"><button type="button" class="btn btn-sm" data-map-zoom="in" title="Zoom in">+</button><button type="button" class="btn btn-sm" data-map-zoom="out" title="Zoom out">−</button><button type="button" class="btn btn-sm" data-map-zoom="fit" title="Fit all units">Fit</button></span>
${ui.placing ? `<span class="map-placing">Click the map where <strong>${escapeHtml(ui.placing)}</strong> is <button type="button" class="btn btn-sm" data-map-place-cancel>Cancel</button></span>` : ''}${Object.keys(loadCustom()).length ? `<button type="button" class="btn btn-sm" data-map-copy-places title="Copy the stations placed by hand, to send them in and have them built in">Copy placed stations (${Object.keys(loadCustom()).length})</button>` : ''}<span class="muted map-note">${m.shown} unit${m.shown === 1 ? '' : 's'} at ${m.places.length} location${m.places.length === 1 ? '' : 's'}${m.unplaced.length ? ` · ${m.unplaced.length} with no known location` : ''}</span>
</div>
<div class="map-legend">${legend}<span class="map-legend-item static"><span class="map-shop-key"></span>Shop</span><span class="map-legend-item static"><span class="map-route-key"></span>Train → destination</span><span class="map-legend-item static" title="The report station has no coordinates on file, so the units are placed at their state / province"><span class="map-approx-key"></span>Dashed ring: placed by state / province</span></div>
<div class="map-body"><div class="map-canvas${ui.placing ? ' placing' : ''}"><svg id="unitMapSvg" xmlns="${SVGNS}" viewBox="${ui.view.join(' ')}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Map of units by location">${basemapSvg()}<g class="map-net">${networkSvg()}</g><g class="map-routes">${routes}</g><g class="map-places">${places}</g><g class="map-shops">${shopSvg}</g></svg></div>
<aside class="map-side" id="mapSide">${placeList(selected)}</aside></div>`;
  setView(ui.view);
}
