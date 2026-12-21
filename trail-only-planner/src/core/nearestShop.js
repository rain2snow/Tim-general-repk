/**
 * Rebuild addition: a unit the planner would leave with no target shop is mapped to the closest
 * repair location. Distance is straight-line (great-circle) km from the unit's train destination
 * (when on a train) or present location to each shop. A station with no coordinates falls back to
 * the closest shop to its state / province, then to the shop that serves its LMS subregion.
 */
import { SHOP_CODES } from './constants.js';
import { SHOP_GEO, STATION_GEO } from './stationGeo.js';

/** Fallback when the station is not in the table: a rough, population-weighted point per state / province. */
export const STATE_POINT = {
  BC: [49.6, -121.5], AB: [52.3, -113.6], SK: [51.3, -105.8], MB: [49.9, -97.6], ON: [44.2, -79.8], QC: [46.4, -72.6], NB: [46.2, -66.2], NS: [45.0, -63.6],
  MN: [45.6, -93.6], WI: [44.0, -89.2], MI: [43.0, -84.5], IL: [41.0, -88.8], IN: [40.2, -86.4], OH: [40.6, -83.0], IA: [42.0, -93.4], MO: [38.6, -91.8],
  KY: [37.8, -85.5], TN: [35.6, -87.6], MS: [32.4, -89.8], LA: [30.8, -91.4], AL: [33.2, -86.8], AR: [34.8, -92.4], ND: [47.2, -99.6], NY: [42.9, -75.0], PA: [40.8, -77.4]
};
/** Last fallback: LMS subregion has no coordinates: LMS subregion -> serving shop. */
export const SUBREGION_SHOP = {
  'MOUNTAIN SOUTH': 'THO', 'MOUNTAIN NORTH': 'PRG', 'YELLOWHEAD': 'EDM', 'PRAIRIE NORTH': 'SYM', 'PRAIRIE SOUTH': 'SYM',
  'GREAT LAKES': 'MAC', 'CHAMPLAIN': 'TAS', 'CENTRAL': 'WCT', 'MIDWEST': 'PRO', 'GULF': 'MEM', 'IOWA': 'WRL'
};

/** Provinces whose line points are planned to one shop whatever the distance or LMS tag (Tim, 2026-12-21: Saskatchewan to SYM, not EDM). */
export const PROVINCE_SHOP = { SK: 'SYM' };

/** The province rule for a unit at, or on a train to, a line point: -> the same shape as nearestShopFor, or null. */
export function provinceShopFor(u, shops = SHOP_CODES) {
  const st = u.train ? u.canonDest : u.canonPresent;
  const s = st && PROVINCE_SHOP[String(st).trim().slice(-2)];
  if (!s || !shops.includes(s)) return null;
  const g = STATION_GEO[st];
  return { shop: s, method: 'PROVINCE', from: st, km: g && SHOP_GEO[s] ? Math.round(haversineKm(g, SHOP_GEO[s])) : null };
}

export function haversineKm([la1, lo1], [la2, lo2]) {
  const r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
  const a = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Closest shop to a point, among `shops` (default: every shop with coordinates). */
export function closestShop(pt, shops = SHOP_CODES) {
  let best = null;
  for (const c of shops) {
    const g = SHOP_GEO[c]; if (!g) continue;
    const km = haversineKm(pt, g);
    if (!best || km < best.km) best = { shop: c, km };
  }
  return best;
}

/**
 * @returns {{shop:string, method:'PROVINCE'|'DEST'|'PRESENT'|'STATE'|'SUBREGION', from:string, km:number|null}|null}
 */
export function nearestShopFor(u, shops = SHOP_CODES) {
  const rule = provinceShopFor(u, shops);
  if (rule) return rule;
  const tries = u.train ? [['DEST', u.canonDest], ['PRESENT', u.canonPresent]] : [['PRESENT', u.canonPresent], ['DEST', u.canonDest]];
  for (const [method, st] of tries) {
    const g = st && STATION_GEO[st];
    if (!g) continue;
    const best = closestShop(g, shops);
    if (best) return { shop: best.shop, method, from: st, km: Math.round(best.km) };
  }
  for (const [method, st] of tries) {
    const g = st && STATE_POINT[String(st).slice(-2)];
    if (!g) continue;
    const best = closestShop(g, shops);
    if (best) return { shop: best.shop, method: 'STATE', from: st, km: null };
  }
  const sub = String(u.subregion || '').trim().toUpperCase(), s = SUBREGION_SHOP[sub];
  if (s && shops.includes(s)) return { shop: s, method: 'SUBREGION', from: sub, km: null };
  return null;
}

export function describeShopBasis(b) {
  if (!b) return '';
  if (b.method === 'PROVINCE') return `${b.from.slice(-2)} line points are planned to ${b.shop} (province rule)`;
  if (b.method === 'STATE') return `Nearest repair location by state / province (${b.from.slice(-2)})`;
  if (b.method === 'SUBREGION') return `Nearest repair location by subregion (${b.from})`;
  return `Nearest repair location to ${b.method === 'DEST' ? 'train destination' : 'present location'} (~${b.km} km straight line)`;
}
