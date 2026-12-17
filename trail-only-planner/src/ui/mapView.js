/**
 * Tab 5 (rebuild addition): Unit Map. Every unit drawn at its present station over the CN network lines
 * (an SVG, no map tiles, so it works offline and from disk). A circle per location, sized by unit count
 * and coloured by the most urgent group there; locations that would overlap at the current zoom merge into
 * one marker (click it to zoom in). Units on a train can get a dashed line to their destination.
 * Wheel, pinch, buttons or a list click zoom; drag pans. The side panel lists where the work is, finds a
 * unit or station, and lists the units of the selected location; a unit opens the Inspector.
 * View settings (colour by, shop, routes, hidden groups, full screen) are per browser session, not shared.
 */
import { appState } from './state.js';
import { escapeHtml } from '../core/format.js';
import { buildUnitMap, MAP_COLOR_MODES, mapShops, project, unproject, bounds, unitGroup, clusterPlaces, placeRadius } from '../core/unitMap.js';
import basemap from '../../data/basemap.json';
import { SHOP_CODES } from '../core/constants.js';
import network from '../../data/cn-network-lite.json';
import { openInspector } from './inspector.js';

const TONE = { red: 'var(--red-ink)', amber: 'var(--amber-ink)', green: 'var(--green-ink)', blue: 'var(--blue-ink)', purple: '#7B4FB8', grey: 'var(--muted)' };
const SVGNS = 'http://www.w3.org/2000/svg';
const CANADA = new Set(['ON', 'QC', 'AB', 'BC', 'SK', 'MB', 'NB', 'NS', 'PE', 'NL', 'NT', 'NU', 'YT']);
const ui = { mode: 'plan', shop: '', routes: false, hidden: new Set(), sel: [], hit: null, find: '', full: false, view: null, home: null, k: 0, wired: false, placing: null };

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
  basePaths = `<g class="map-regions">${basemap.regions.map((r) => `<path class="map-region c-${CANADA.has(r.c) ? 'ca' : 'us'}" d="${path(r.p)}"/>`).join('')}</g><g class="map-lakes">${basemap.lakes.map((l) => `<path class="map-lake" d="${path(l)}"/>`).join('')}</g>`;
  return basePaths;
}

let netPaths = null;
function networkSvg() {
  if (netPaths) return netPaths;
  netPaths = network.lines.map((l) => `<polyline class="map-line${l.r ? ' main' : ''}${l.x ? ' rights' : ''}" points="${l.p.map((pt) => project(pt).join(',')).join(' ')}"/>`).join('');
  return netPaths;
}

const svgEl = () => document.getElementById('unitMapSvg');

/**
 * The view box always has the canvas's own shape, so one screen pixel is `k` map units on both axes and a
 * screen point converts to the map with no letterbox offset (drag, wheel, pinch and placing all rely on it).
 */
function fitBox(v) {
  const svg = svgEl(), b = svg && svg.getBoundingClientRect();
  if (!b || !b.width || !b.height) return v;
  const [x, y, w, h] = v, a = b.width / b.height;
  if (w / h > a) { const nh = w / a; return [x, y - (nh - h) / 2, w, nh]; }
  const nw = h * a;
  return [x - (nw - w) / 2, y, nw, h];
}
function toMap(cx, cy) {
  const b = svgEl().getBoundingClientRect(), [x, y, w] = ui.view, k = w / b.width;
  return [x + (cx - b.left) * k, y + (cy - b.top) * k];
}
const minW = () => ui.home[2] / 60, maxW = () => ui.home[2] * 1.5;

function setView(v) {
  ui.view = fitBox(v);
  const svg = svgEl();
  if (!svg) return;
  svg.setAttribute('viewBox', ui.view.join(' '));
  const b = svg.getBoundingClientRect(), k = b.width ? ui.view[2] / b.width : ui.home[2] / 1000;
  svg.querySelectorAll('[data-r]').forEach((c) => c.setAttribute('r', String(Number(c.getAttribute('data-r')) * k)));
  svg.querySelectorAll('[data-fs]').forEach((t) => t.setAttribute('font-size', String(Number(t.getAttribute('data-fs')) * k)));
  svg.querySelectorAll('[data-dy]').forEach((t) => t.setAttribute('dy', String(Number(t.getAttribute('data-dy')) * k)));
  if (Math.abs(k - ui.k) > ui.k * 0.01) { ui.k = k; drawMarkers(); }
}

function zoomAt(f, cx, cy) {
  const [x, y, w, h] = ui.view, nw = Math.min(maxW(), Math.max(minW(), w * f)), r = nw / w;
  setView([cx - (cx - x) * r, cy - (cy - y) * r, w * r, h * r]);
}

/** Zoom to show projected points (at least `minWidth` wide). */
function fitPoints(pts, minWidth) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const w = Math.max(minWidth, (x1 - x0) * 1.6), h = Math.max(w * 0.6, (y1 - y0) * 1.6);
  setView([(x0 + x1) / 2 - w / 2, (y0 + y1) / 2 - h / 2, w, h]);
}

let lastMap = null, markers = [];
const placeByKey = (k) => lastMap && lastMap.places.find((p) => p.key === k);
const tones = () => Object.fromEntries(MAP_COLOR_MODES[ui.mode].groups.map((g) => [g.key, TONE[g.tone]]));

/** Location markers for the current zoom: overlapping locations are merged into one numbered marker. */
function drawMarkers() {
  const g = document.querySelector('#unitMapSvg .map-places');
  if (!g || !lastMap) return;
  const k = ui.k, tone = tones(), labels = ui.home && ui.view[2] < ui.home[2] / 3;
  markers = clusterPlaces(lastMap.places, k, ui.mode);
  g.innerHTML = markers.map((c, i) => {
    const [x, y] = c.pt, r = placeRadius(c.n) * k, one = c.places.length === 1, p = c.places[0];
    const sel = c.places.some((q) => ui.sel.includes(q.key));
    const title = one ? `${p.name}: ${c.n} unit${c.n === 1 ? '' : 's'}` : `${c.places.length} locations, ${c.n} units: ${c.places.map((q) => q.key).join(', ')}. Click to zoom in.`;
    const cls = `map-place${one ? '' : ' cluster'}${sel ? ' selected' : ''}${one && p.approx ? ' approx' : ''}`;
    const attr = one ? `data-map-place="${escapeHtml(p.key)}"` : `data-map-cluster="${i}"`;
    const ring = one ? '' : `<circle class="map-cluster-ring" cx="${x}" cy="${y}" r="${r + 3 * k}"/>`;
    const label = one && labels ? `<text class="map-label" x="${x + r + 4 * k}" y="${y}" font-size="${11 * k}" dy="${4 * k}">${escapeHtml(stationLabel(p.key))}</text>` : '';
    return `<g class="${cls}" ${attr}><title>${escapeHtml(title)}</title>${ring}<circle cx="${x}" cy="${y}" r="${r}" fill="${tone[c.top]}"/><text x="${x}" y="${y}" font-size="${11 * k}" dy="${4 * k}" text-anchor="middle">${c.n}</text>${label}</g>`;
  }).join('');
}

function select(keys, { zoom = false } = {}) {
  ui.sel = keys;
  if (zoom && keys.length) {
    const pts = keys.map(placeByKey).filter(Boolean).map((p) => project(p.pt));
    if (pts.length) fitPoints(pts, Math.min(ui.view[2], ui.home[2] / 8));
  }
  drawMarkers();
  showSide();
}

function goToUnit(id) {
  const p = lastMap && lastMap.places.find((q) => q.units.some((u) => u.id === id));
  if (!p) { openInspector(id); return; }
  ui.hit = id;
  select([p.key], { zoom: true });
  const row = document.querySelector(`#mapSide [data-map-unit="${CSS.escape(id)}"]`);
  if (row) row.scrollIntoView({ block: 'nearest' });
}

/** Height of the sticky header (0 on phones, where it scrolls away). */
function headerHeight() {
  const head = document.querySelector('.top-command-bar');
  return head && getComputedStyle(head).position === 'sticky' ? head.getBoundingClientRect().height : 0;
}

/** Height of the map: the rest of the window under the sticky header, so the whole map is on screen. */
function sizeCanvas() {
  const root = document.getElementById('mapView'), canvas = root && root.querySelector('.map-canvas');
  if (!canvas || ui.full) return;
  const hh = headerHeight();
  const tabs = document.querySelector('.view-tabs-bar') || root;
  const above = canvas.getBoundingClientRect().top - tabs.getBoundingClientRect().top;
  root.style.setProperty('--map-offset', `${Math.round(hh + above + 16)}px`);
}

function wire(root) {
  if (ui.wired) return;
  ui.wired = true;
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'mapColorBy') { ui.mode = t.value; ui.hidden = new Set(); ui.k = 0; renderMapView(); }
    else if (t.id === 'mapShop') { ui.shop = t.value; ui.sel = []; ui.home = null; renderMapView(); }
    else if (t.id === 'mapRoutes') { ui.routes = t.checked; renderMapView(); }
  });
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'mapFind') return;
    ui.find = e.target.value;
    ui.sel = [];
    ui.hit = null;
    drawMarkers();
    showSide();
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.id !== 'mapFind' || e.key !== 'Enter') return;
    const first = document.querySelector('#mapSide [data-map-find-unit], #mapSide [data-map-goto]');
    if (first) first.click();
  });
  root.addEventListener('click', (e) => {
    const on = (sel) => e.target.closest(sel);
    if (on('[data-map-place-station]')) { ui.placing = on('[data-map-place-station]').getAttribute('data-map-place-station'); renderMapView(); return; }
    if (on('[data-map-place-cancel]')) { ui.placing = null; renderMapView(); return; }
    if (on('[data-map-unplace]')) { delete loadCustom()[on('[data-map-unplace]').getAttribute('data-map-unplace')]; saveCustom(); renderMapView(); return; }
    if (on('[data-map-copy-places]')) { copyPlaces(on('[data-map-copy-places]')); return; }
    if (on('[data-map-full]')) { setFull(!ui.full); return; }
    if (ui.placing && on('#unitMapSvg') && !root.dragged) {
      loadCustom()[ui.placing] = unproject(toMap(e.clientX, e.clientY));
      saveCustom(); ui.sel = [ui.placing]; ui.placing = null; renderMapView(); return;
    }
    const g = on('[data-map-group]');
    if (g) { const k = g.getAttribute('data-map-group'); if (ui.hidden.has(k)) ui.hidden.delete(k); else ui.hidden.add(k); renderMapView(); return; }
    const z = on('[data-map-zoom]');
    if (z) { const a = z.getAttribute('data-map-zoom'); if (a === 'fit') setView(ui.home.slice()); else { const [x, y, w, h] = ui.view; zoomAt(a === 'in' ? 0.6 : 1 / 0.6, x + w / 2, y + h / 2); } return; }
    if (on('[data-map-find-unit]')) { goToUnit(on('[data-map-find-unit]').getAttribute('data-map-find-unit')); return; }
    if (on('[data-map-unit]')) { openInspector(on('[data-map-unit]').getAttribute('data-map-unit')); return; }
    if (on('[data-map-goto]')) { select([on('[data-map-goto]').getAttribute('data-map-goto')], { zoom: true }); return; }
    if (on('[data-map-close]')) { ui.hit = null; select([]); return; }
    if (root.dragged) return;
    const c = on('[data-map-cluster]');
    if (c) { const m = markers[Number(c.getAttribute('data-map-cluster'))]; if (m) select(m.places.map((p) => p.key), { zoom: true }); return; }
    const p = on('[data-map-place]');
    if (p) { ui.hit = null; select([p.getAttribute('data-map-place')]); }
  });
  root.addEventListener('wheel', (e) => {
    if (!e.target.closest('#unitMapSvg')) return;
    e.preventDefault();
    const [mx, my] = toMap(e.clientX, e.clientY);
    zoomAt(e.deltaY < 0 ? 0.8 : 1.25, mx, my);
  }, { passive: false });

  // One pointer drags, two pinch (touch screens). Each pointer is tracked by id.
  const pts = new Map();
  let gesture = null;
  const start = () => {
    const b = svgEl().getBoundingClientRect(), v = ui.view.slice(), k0 = v[2] / b.width, [a, c] = [...pts.values()];
    gesture = c
      ? { b, v, k0, d: Math.hypot(a.x - c.x, a.y - c.y) || 1, m: [v[0] + ((a.x + c.x) / 2 - b.left) * k0, v[1] + ((a.y + c.y) / 2 - b.top) * k0] }
      : { b, v, k0, x: a.x, y: a.y };
  };
  root.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#unitMapSvg') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (!pts.size) root.dragged = false;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    start();
  });
  window.addEventListener('pointermove', (e) => {
    if (!gesture || !pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const { b, v, k0 } = gesture, [a, c] = [...pts.values()];
    if (c && gesture.d) {
      root.dragged = true;
      const k = Math.min(maxW(), Math.max(minW(), k0 * gesture.d / (Math.hypot(a.x - c.x, a.y - c.y) || 1) * b.width)) / b.width;
      const mx = (a.x + c.x) / 2 - b.left, my = (a.y + c.y) / 2 - b.top;
      setView([gesture.m[0] - mx * k, gesture.m[1] - my * k, b.width * k, b.height * k]);
      return;
    }
    const dx = a.x - gesture.x, dy = a.y - gesture.y;
    if (!root.dragged && Math.abs(dx) + Math.abs(dy) < 5) return;
    root.dragged = true;
    setView([v[0] - dx * k0, v[1] - dy * k0, v[2], v[3]]);
  });
  const end = (e) => {
    if (!pts.delete(e.pointerId)) return;
    if (pts.size) start(); else { gesture = null; setTimeout(() => { root.dragged = false; }, 0); }
  };
  window.addEventListener('pointerup', end);
  window.addEventListener('pointercancel', end);

  // Esc leaves full screen, unless it is closing the Inspector first (capture: runs before app.js clears it).
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && ui.full && appState.selectedUnitId === null && appState.activeView === 'map') setFull(false); }, true);
  window.addEventListener('resize', () => { if (appState.activeView === 'map' && ui.view) { sizeCanvas(); setView(ui.view); } });
}

function setFull(on) {
  ui.full = on;
  document.getElementById('mapView').classList.toggle('map-full', on);
  document.body.classList.toggle('map-full-open', on);
  const btn = document.querySelector('[data-map-full]');
  if (btn) btn.textContent = on ? '✕ Exit full screen' : '⛶ Full screen';
  sizeCanvas();
  setView(ui.view);
}

async function copyPlaces(btn) {
  const text = JSON.stringify(loadCustom(), null, 1);
  try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied ✓'; } catch { window.prompt('Placed stations (copy this):', text); }
}

/** 'NVANCOUVEBC' -> 'NVANCOUVE BC' (report station codes end in the province / state). */
const stationLabel = (key) => key.length > 3 ? `${key.slice(0, -2).trim()} ${key.slice(-2)}` : key;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const groupOf = (u) => MAP_COLOR_MODES[ui.mode].groups.find((x) => x.key === unitGroup(u, ui.mode));
const order = () => MAP_COLOR_MODES[ui.mode].groups.map((g) => g.key);

function unitRows(units, attr = 'data-map-unit') {
  const o = order();
  return units.slice().sort((a, b) => o.indexOf(unitGroup(a, ui.mode)) - o.indexOf(unitGroup(b, ui.mode)) || a.id.localeCompare(b.id)).map((u) => {
    const g = groupOf(u);
    return `<li><button type="button" class="map-unit${ui.hit === u.id ? ' hit' : ''}" ${attr}="${escapeHtml(u.id)}"><span class="map-dot" style="background:${TONE[g.tone]}"></span><strong class="mono">${escapeHtml(u.id)}</strong> <span class="badge">${escapeHtml(u.status || '—')}</span> <span class="muted">${escapeHtml(u.targetShop || 'no shop')}</span><div class="muted map-unit-sub">${u.train ? `On ${escapeHtml(u.train)} → ${escapeHtml(u.canonDest || '?')}` : 'In yard'} · ${escapeHtml(g.label)}</div></button></li>`;
  }).join('');
}

function placeFix(place) {
  const c = loadCustom();
  if (place.approx) return `<div class="map-place-fix"><strong>Location not on file.</strong> Shown near the middle of its province / state. <button type="button" class="btn btn-sm" data-map-place-station="${escapeHtml(place.key)}">📍 Place on map</button></div>`;
  if (c[place.key]) return `<div class="map-place-fix muted">Placed by hand in this browser. <button type="button" class="btn btn-sm" data-map-place-station="${escapeHtml(place.key)}">Move</button> <button type="button" class="btn btn-sm" data-map-unplace="${escapeHtml(place.key)}">Clear</button></div>`;
  return '';
}

/** The units of the selected location(s); several locations (a merged marker) get one heading each. */
function selectedList(places) {
  const n = places.reduce((s, p) => s + p.units.length, 0);
  const head = `<div class="map-side-head"><button type="button" class="btn btn-sm" data-map-close title="Back to all locations">‹ All</button><strong>${escapeHtml(places.length === 1 ? stationLabel(places[0].key) : plural(places.length, 'location'))}</strong><span class="muted">${plural(n, 'unit')}</span></div>`;
  if (places.length === 1) return head + placeFix(places[0]) + `<ul class="map-unit-list">${unitRows(places[0].units)}</ul>`;
  return head + places.map((p) => `<div class="map-sub-head"><button type="button" class="map-link" data-map-goto="${escapeHtml(p.key)}">${escapeHtml(stationLabel(p.key))}</button><span class="muted">${p.units.length}</span></div><ul class="map-unit-list">${unitRows(p.units)}</ul>`).join('');
}

function countChips(counts) {
  return MAP_COLOR_MODES[ui.mode].groups.filter((g) => counts[g.key]).map((g) => `<span class="map-chip" style="--c:${TONE[g.tone]}">${counts[g.key]}</span>`).join('');
}

/** No selection: search results, or every location with the most urgent first, then units with no location. */
function overview() {
  const q = ui.find.trim().toUpperCase();
  if (q) {
    const units = (appState.plannedUnits || []).filter((u) => (!ui.shop || u.targetShop === ui.shop) && (u.id.toUpperCase().includes(q) || String(u.train || '').toUpperCase().includes(q))).slice(0, 40);
    const places = lastMap.places.filter((p) => p.key.toUpperCase().includes(q)).slice(0, 20);
    if (!units.length && !places.length) return `<div class="map-side-empty"><strong>Nothing matches “${escapeHtml(ui.find)}”.</strong><div class="muted">Search by unit number (e.g. 2323), train or station.</div></div>`;
    return (units.length ? `<div class="map-sub-head"><strong>Units</strong><span class="muted">${units.length}</span></div><ul class="map-unit-list">${unitRows(units, 'data-map-find-unit')}</ul>` : '')
      + (places.length ? `<div class="map-sub-head"><strong>Stations</strong><span class="muted">${places.length}</span></div><ul class="map-unit-list">${places.map(placeRow).join('')}</ul>` : '');
  }
  const o = order();
  const list = lastMap.places.slice().sort((a, b) => o.indexOf(a.top) - o.indexOf(b.top) || b.units.length - a.units.length || a.key.localeCompare(b.key));
  const lost = lastMap.unplaced.length ? `<div class="map-sub-head"><strong>No known location</strong><span class="muted">${lastMap.unplaced.length}</span></div><ul class="map-unit-list">${unitRows(lastMap.unplaced)}</ul>` : '';
  return `<div class="map-sub-head"><strong>Locations, most urgent first</strong><span class="muted">${list.length}</span></div><ul class="map-unit-list">${list.map(placeRow).join('')}</ul>${lost}<div class="map-side-tip muted">Click a location to zoom to it and list its units. Scroll or pinch to zoom, drag to move. A ringed marker holds several nearby locations.</div>`;
}

function placeRow(p) {
  return `<li><button type="button" class="map-unit map-loc" data-map-goto="${escapeHtml(p.key)}"><span class="map-dot" style="background:${TONE[MAP_COLOR_MODES[ui.mode].groups.find((g) => g.key === p.top).tone]}"></span><strong class="mono">${escapeHtml(stationLabel(p.key))}</strong>${p.approx ? ' <span class="muted" title="Location not on file">≈</span>' : ''}<span class="map-chips">${countChips(p.counts)}</span></button></li>`;
}

function showSide() {
  const side = document.getElementById('mapSide');
  if (!side || !lastMap) return;
  const places = ui.sel.map(placeByKey).filter(Boolean);
  side.innerHTML = places.length ? selectedList(places) : overview();
  side.scrollTop = 0;
}

export function renderMapView() {
  const root = document.getElementById('mapView');
  if (!root) return;
  const count = document.getElementById('mapUnitCount');
  const units = appState.plannedUnits || [];
  const groupKeys = MAP_COLOR_MODES[ui.mode].groups.map((g) => g.key).filter((k) => !ui.hidden.has(k));
  const m = buildUnitMap(units, { mode: ui.mode, shop: ui.shop, groups: new Set(groupKeys), custom: loadCustom() });
  if (count) count.textContent = String(m.shown);
  lastMap = m;
  if (appState.activeView !== 'map') return;   // drawn when the tab opens
  const all = buildUnitMap(units, { mode: ui.mode, shop: ui.shop, custom: loadCustom() });
  wire(root);
  const focused = document.activeElement && document.activeElement.id === 'mapFind';
  const shops = mapShops().filter((s) => !ui.shop || s.code === ui.shop);
  const fitPts = all.places.map((p) => p.pt).concat(shops.map((s) => s.pt));
  if (!ui.home) { const [x0, y0, x1, y1] = bounds(fitPts.length ? fitPts : mapShops().map((s) => s.pt), 120); ui.home = [x0, y0, x1 - x0, y1 - y0]; ui.view = null; }
  const tone = tones();
  const routes = ui.routes ? m.routes.map((r) => { const [x1, y1] = project(r.from), [x2, y2] = project(r.to); return `<line class="map-route" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${tone[r.group]}"/>`; }).join('') : '';
  const shopSvg = shops.map((s) => { const [x, y] = project(s.pt); return `<g class="map-shop"><circle cx="${x}" cy="${y}" data-r="15" r="15"/></g>`; }).join('');
  const shopCodes = shops.map((s) => { const [x, y] = project(s.pt); return `<g class="map-shop"><text x="${x}" y="${y}" data-fs="13" font-size="13" data-dy="-21" dy="-21" text-anchor="middle">${escapeHtml(s.code)}</text></g>`; }).join('');
  const legend = all.legend.map((g) => `<button type="button" class="map-legend-item${ui.hidden.has(g.key) ? ' off' : ''}" data-map-group="${g.key}" title="Show / hide"><span class="map-dot" style="background:${TONE[g.tone]}"></span>${escapeHtml(g.label)} <strong>${g.count}</strong></button>`).join('');
  const shopOpts = ['<option value="">All shops</option>'].concat(SHOP_CODES.map((c) => `<option value="${c}"${ui.shop === c ? ' selected' : ''}>${c}</option>`)).join('');
  const modeOpts = Object.entries(MAP_COLOR_MODES).map(([k, v]) => `<option value="${k}"${ui.mode === k ? ' selected' : ''}>${escapeHtml(v.label)}</option>`).join('');
  const placed = Object.keys(loadCustom()).length;
  root.classList.toggle('map-full', ui.full);
  root.innerHTML = `<div class="map-toolbar">
<input type="search" id="mapFind" class="search-input map-find" placeholder="Find unit, train or station…" value="${escapeHtml(ui.find)}" aria-label="Find a unit, train or station">
<label>Colour by <select id="mapColorBy" class="select-input">${modeOpts}</select></label>
<label>Target shop <select id="mapShop" class="select-input">${shopOpts}</select></label>
<label class="map-check"><input type="checkbox" id="mapRoutes"${ui.routes ? ' checked' : ''}> Train routes</label>
<button type="button" class="btn btn-sm map-full-btn" data-map-full>${ui.full ? '✕ Exit full screen' : '⛶ Full screen'}</button>
${ui.placing ? `<span class="map-placing">Click the map where <strong>${escapeHtml(ui.placing)}</strong> is <button type="button" class="btn btn-sm" data-map-place-cancel>Cancel</button></span>` : ''}${placed ? `<button type="button" class="btn btn-sm" data-map-copy-places title="Copy the stations placed by hand, to send them in and have them built in">Copy placed stations (${placed})</button>` : ''}<span class="muted map-note">${plural(m.shown, 'unit')} at ${plural(m.places.length, 'location')}${m.unplaced.length ? ` · ${m.unplaced.length} with no known location` : ''}</span>
</div>
<div class="map-legend">${legend}<span class="map-legend-item static"><span class="map-shop-key"></span>Shop</span><span class="map-legend-item static" title="Several nearby locations merged at this zoom: click to zoom in"><span class="map-cluster-key"></span>Several locations</span>${ui.routes ? '<span class="map-legend-item static"><span class="map-route-key"></span>Train → destination</span>' : ''}<span class="map-legend-item static" title="The report station has no coordinates on file, so the units are placed at their state / province"><span class="map-approx-key"></span>Placed by province / state</span></div>
<div class="map-body"><div class="map-canvas${ui.placing ? ' placing' : ''}"><svg id="unitMapSvg" xmlns="${SVGNS}" viewBox="${(ui.view || ui.home).join(' ')}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Map of units by location">${basemapSvg()}<g class="map-net">${networkSvg()}</g><g class="map-routes">${routes}</g><g class="map-shops">${shopSvg}</g><g class="map-places"></g><g class="map-shop-codes">${shopCodes}</g></svg>
<span class="map-zoom"><button type="button" class="btn btn-sm" data-map-zoom="in" title="Zoom in" aria-label="Zoom in">+</button><button type="button" class="btn btn-sm" data-map-zoom="out" title="Zoom out" aria-label="Zoom out">−</button><button type="button" class="btn btn-sm" data-map-zoom="fit" title="Fit all units">Fit</button></span></div>
<aside class="map-side" id="mapSide"></aside></div>`;
  sizeCanvas();
  ui.home = fitBox(ui.home);
  if (!ui.view) {   // a new home view: leave room for the biggest markers at the edges
    const b = svgEl().getBoundingClientRect(), [x, y, w, h] = ui.home, f = b.width > 120 ? b.width / (b.width - 80) : 1;
    ui.home = fitBox([x - w * (f - 1) / 2, y - h * (f - 1) / 2, w * f, h * f]);
    ui.view = ui.home.slice();
  }
  ui.k = 0;
  setView(ui.view);
  showSide();
  if (focused) { const f = document.getElementById('mapFind'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); }
}

/** Opening the tab scrolls the map up under the sticky header, so the whole map is on screen. */
export function showMapTab() {
  renderMapView();
  const root = document.getElementById('mapView'), tabs = document.querySelector('.view-tabs-bar');
  if (!root || ui.full) return;
  const hh = headerHeight();
  const top = (tabs || root).getBoundingClientRect().top + window.scrollY - hh - 4;
  if (Math.abs(window.scrollY - top) > 2) window.scrollTo({ top, behavior: 'auto' });
  sizeCanvas();
  setView(ui.view);
}
