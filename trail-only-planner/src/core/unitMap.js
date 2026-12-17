/**
 * Rebuild addition: the Unit Map tab. Pure logic: where each unit is (its present station, or the
 * state / province point when the station has no coordinates), where a unit on a train is heading, and
 * which colour group it falls in. The UI (ui/mapView.js) draws it as an SVG over the CN network lines,
 * so it works offline.
 */
import { SHOP_GEO, STATION_GEO } from './stationGeo.js';
import { STATE_POINT } from './nearestShop.js';
import { lookupStation } from './placeLookup.js';

/** Colour groups per "colour by" choice, in legend order. `tone` names a theme colour (mapView.js). */
export const MAP_COLOR_MODES = {
  plan: {
    label: 'Shop plan',
    groups: [
      { key: 'COMMITTED', label: 'Committed', tone: 'green' },
      { key: 'TODAY', label: 'Slot today', tone: 'red' },
      { key: 'TOMORROW', label: 'Slot tomorrow', tone: 'amber' },
      { key: 'LATER', label: 'Slot day +2 or later', tone: 'blue' },
      { key: 'MP', label: 'Motive Power / not assigned', tone: 'purple' },
      { key: 'NONE', label: 'No slot', tone: 'grey' }
    ]
  },
  status: {
    label: 'Unit status',
    groups: [
      { key: 'DEAD', label: 'Dead (LD / DM / DIT)', tone: 'red' },
      { key: 'MOVING_DEAD', label: 'DH / LH / SS', tone: 'amber' },
      { key: 'ON_TRAIN', label: 'Working, on a train', tone: 'blue' },
      { key: 'STOPPED', label: 'Working, in a yard', tone: 'grey' }
    ]
  },
  defect: {
    label: 'Defect type',
    groups: [
      { key: 'FRA', label: 'FRA overdue', tone: 'red' },
      { key: 'HEAVY', label: 'Heavy Bay', tone: 'amber' },
      { key: 'INSPECTION', label: 'Inspection due', tone: 'blue' },
      { key: 'OTHER', label: 'Other defects', tone: 'grey' }
    ]
  }
};

const DEAD = new Set(['LD', 'DM', 'DIT']), MOVING_DEAD = new Set(['DH', 'LH', 'SS']);

/** Colour group of one unit for a mode. */
export function unitGroup(u, mode = 'plan') {
  if (mode === 'status') {
    if (DEAD.has(u.status)) return 'DEAD';
    if (MOVING_DEAD.has(u.status)) return 'MOVING_DEAD';
    return u.train ? 'ON_TRAIN' : 'STOPPED';
  }
  if (mode === 'defect') {
    if (u.isFraOverdue) return 'FRA';
    if (u.isHeavyPool) return 'HEAVY';
    if (u.isNonFraOverdue || u.repairCategory === 'SCHEDULED_INSPECTION') return 'INSPECTION';
    return 'OTHER';
  }
  if (u.override && u.override.confirmedAddressed === true) return 'COMMITTED';
  if (u.action === 'REFER_TO_MOTIVE_POWER' || u.action === 'PLANNER_NOT_ASSIGNED') return 'MP';
  if (!u.slotAllocated) return 'NONE';
  if (u.dayBucket === 'DAY_0') return 'TODAY';
  if (u.dayBucket === 'DAY_1') return 'TOMORROW';
  return 'LATER';
}

/** Small fixed offset (up to ~0.7°) so unplaced stations of one province do not sit on top of each other. */
function jitter(st, [la, lo]) {
  let h = 0;
  for (const ch of String(st)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const a = (h % 360) * Math.PI / 180, r = 0.25 + ((h >>> 9) % 50) / 100;
  return [Math.round((la + r * Math.sin(a) * 0.6) * 100) / 100, Math.round((lo + r * Math.cos(a)) * 100) / 100];
}

/**
 * [lat, lon] of a station. Order: the console's station table, a place set by a planner on the map
 * (`custom`), the hand-placed / gazetteer lookup, then the province / state point (approx: true).
 * -> { pt, approx, how } | null
 */
export function stationPoint(st, custom = null) {
  if (!st) return null;
  if (STATION_GEO[st]) return { pt: STATION_GEO[st], approx: false, how: 'table' };
  if (custom && Array.isArray(custom[st])) return { pt: custom[st], approx: false, how: 'planner' };
  const l = lookupStation(st);
  if (l) return { pt: l.pt, approx: false, how: l.how };
  const code = String(st).slice(-2), s = STATE_POINT[code === 'PQ' ? 'QC' : code];
  return s ? { pt: jitter(st, s), approx: true, how: 'state' } : null;
}

/**
 * Units grouped by the place they are now. Each place: { key, name, pt, approx, units, counts, top }
 * where `top` is the first legend group (most urgent) present. `routes` are the on-train units with a
 * known destination: { id, from, to, group }. `unplaced` are units with no usable location.
 * Options: mode (colour by), shop (only units whose target shop is this), groups (Set of group keys to keep).
 */
export function buildUnitMap(units, { mode = 'plan', shop = '', groups = null, custom = null } = {}) {
  const order = MAP_COLOR_MODES[mode].groups.map((g) => g.key);
  const places = new Map(), routes = [], unplaced = [];
  let shown = 0;
  for (const u of units || []) {
    if (shop && u.targetShop !== shop) continue;
    const group = unitGroup(u, mode);
    if (groups && !groups.has(group)) continue;
    shown++;
    const pres = stationPoint(u.canonPresent, custom);
    const here = pres || (u.train ? stationPoint(u.canonDest, custom) : null);
    if (!here) { unplaced.push(u); continue; }
    const key = pres ? u.canonPresent : u.canonDest;
    let p = places.get(key);
    if (!p) { p = { key, name: here.approx ? `${key} (location not on file)` : key, pt: here.pt, approx: here.approx, how: here.how, units: [], counts: {} }; places.set(key, p); }
    p.units.push(u);
    p.counts[group] = (p.counts[group] || 0) + 1;
    if (u.train && u.canonDest && u.canonDest !== u.canonPresent) {
      const to = stationPoint(u.canonDest, custom);
      if (to && (to.pt[0] !== here.pt[0] || to.pt[1] !== here.pt[1])) routes.push({ id: u.id, from: here.pt, to: to.pt, group });
    }
  }
  const list = [...places.values()].map((p) => Object.assign(p, { top: order.find((k) => p.counts[k]) || order[order.length - 1] }));
  // big places first, so small ones draw on top and stay clickable
  list.sort((a, b) => b.units.length - a.units.length || a.key.localeCompare(b.key));
  const legend = MAP_COLOR_MODES[mode].groups.map((g) => ({ ...g, count: list.reduce((n, p) => n + (p.counts[g.key] || 0), 0) + unplaced.filter((u) => unitGroup(u, mode) === g.key).length }));
  return { places: list, routes, unplaced, shown, legend };
}

/** Inverse of project(): map units -> [lat, lon] (2 decimals). */
export const unproject = ([x, y]) => [Math.round(-y / KY * 100) / 100, Math.round(x / KX * 100) / 100];

/** Shops with coordinates, for the map. */
export const mapShops = () => Object.entries(SHOP_GEO).map(([code, pt]) => ({ code, pt }));

/**
 * Projection: equirectangular with the longitude squeezed by cos(48°), which keeps Canada and the US
 * Midwest / Gulf close to their real shape. -> [x, y] in map units (1 unit ≈ 1 km at 48°N).
 */
const KX = 111.32 * Math.cos(48 * Math.PI / 180), KY = 111.32;
export const project = ([lat, lon]) => [Math.round(lon * KX * 10) / 10, Math.round(-lat * KY * 10) / 10];

/** Bounding box [minX, minY, maxX, maxY] of projected points, with padding (map units). */
export function bounds(pts, pad = 60) {
  if (!pts.length) return [-10000, -6500, -5500, -3300];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { const [x, y] = project(p); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

/** Screen radius (px) of a location's circle for its unit count. */
export const placeRadius = (n) => 7 + Math.sqrt(n) * 4.5;

/**
 * Locations whose circles would overlap at the current zoom, merged into one marker. `k` is map units per
 * screen pixel. Greedy, biggest location first: a location joins the first marker whose circle it would
 * touch, the marker moves to the count-weighted centre. -> [{ key, pt:[x,y] projected, places, n, counts, top }]
 * where a marker of one location keeps that location's key, and a merged one is 'cluster:<first key>'.
 */
export function clusterPlaces(places, k, mode = 'plan') {
  const order = MAP_COLOR_MODES[mode].groups.map((g) => g.key);
  const out = [];
  for (const p of places) {
    const [x, y] = project(p.pt), n = p.units.length;
    const hit = out.find((c) => Math.hypot(c.pt[0] - x, c.pt[1] - y) < (placeRadius(c.n) + placeRadius(n) + 2) * k);
    if (!hit) { out.push({ pt: [x, y], places: [p], n, counts: { ...p.counts } }); continue; }
    hit.pt = [(hit.pt[0] * hit.n + x * n) / (hit.n + n), (hit.pt[1] * hit.n + y * n) / (hit.n + n)];
    hit.n += n;
    hit.places.push(p);
    for (const [g, c] of Object.entries(p.counts)) hit.counts[g] = (hit.counts[g] || 0) + c;
  }
  return out.map((c) => Object.assign(c, {
    key: c.places.length === 1 ? c.places[0].key : 'cluster:' + c.places[0].key,
    top: order.find((g) => c.counts[g]) || order[order.length - 1]
  }));
}
