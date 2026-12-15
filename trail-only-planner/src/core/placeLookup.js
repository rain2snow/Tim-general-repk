/**
 * Rebuild addition (Unit Map): coordinates for a report station that is not in STATION_GEO. Tried in order:
 * STATION_EXTRA (hand-placed CN stations and sidings), then a gazetteer of populated places
 * (data/places.json, GeoNames, CC BY 4.0) matched on the station code's name and province / state:
 * exact name, or, when the code's name is cut to 9 letters, the largest place whose name starts with it.
 */
import places from '../../data/places.json';
import { STATION_EXTRA } from './stationExtra.js';

const STATE_ALIAS = { PQ: 'QC' };
let index = null;
function stateIndex(st) {
  if (!index) index = {};
  if (!index[st]) {
    const list = (places[st] || '').split('|').filter(Boolean).map((r) => { const [n, la, lo] = r.split(':'); return [n, [Number(la), Number(lo)]]; });
    index[st] = { list, byName: new Map(list.map(([n, pt]) => [n, pt])) };
  }
  return index[st];
}

/** Station code -> { name, state } ('WAINWRIGHAB' -> { name: 'WAINWRIGH', state: 'AB', cut: true }). */
export function splitStation(code) {
  const c = String(code || '').toUpperCase();
  if (c.length < 4) return null;
  const st = c.slice(-2), raw = c.slice(0, -2);
  return { name: raw.trim(), state: STATE_ALIAS[st] || st, cut: raw.length >= 9 && raw[raw.length - 1] !== ' ' };
}

const normName = (s) => s.replace(/^SAINTE?\s|^STE?\s/, 'ST').replace(/^MOUNT\s/, 'MT').replace(/^FORT\s/, 'FT').replace(/^PORT\s/, 'PT').replace(/[^A-Z]/g, '');

/** -> { pt:[lat,lon], how:'extra'|'place'|'place-prefix' } | null */
export function lookupStation(code) {
  if (!code) return null;
  if (STATION_EXTRA[code]) return { pt: STATION_EXTRA[code], how: 'extra' };
  const s = splitStation(code);
  if (!s || !places[s.state]) return null;
  const key = normName(s.name);
  if (key.length < 3) return null;
  const idx = stateIndex(s.state);
  const hit = idx.byName.get(key);
  if (hit) return { pt: hit, how: 'place' };
  if (s.cut && key.length >= 7) {
    const p = idx.list.find(([n]) => n.startsWith(key));
    if (p) return { pt: p[1], how: 'place-prefix' };
  }
  return null;
}
