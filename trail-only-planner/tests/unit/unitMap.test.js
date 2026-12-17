import { describe, it, expect } from 'vitest';
import { buildUnitMap, unitGroup, stationPoint, project, unproject, bounds, MAP_COLOR_MODES, clusterPlaces } from '../../src/core/unitMap.js';
import { plan, baseState } from './helpers.js';

const units = plan().units;

describe('unit map', () => {
  it('places every sample unit at a station or state point', () => {
    const m = buildUnitMap(units);
    const placed = m.places.reduce((n, p) => n + p.units.length, 0);
    expect(placed + m.unplaced.length).toBe(units.length);
    expect(m.shown).toBe(units.length);
    expect(m.unplaced.length).toBeLessThanOrEqual(5);
    expect(m.legend.reduce((n, g) => n + g.count, 0)).toBe(units.length);
    for (const p of m.places) expect(p.units.length).toBe(Object.values(p.counts).reduce((a, b) => a + b, 0));
  });
  it('colours by plan, status and defect', () => {
    for (const mode of Object.keys(MAP_COLOR_MODES)) {
      const keys = MAP_COLOR_MODES[mode].groups.map((g) => g.key);
      for (const u of units) expect(keys).toContain(unitGroup(u, mode));
    }
    const c = plan(baseState({ unitOverrides: { CN2323: { confirmedAddressed: true } } })).byId.get('CN2323');
    expect(unitGroup(c, 'plan')).toBe('COMMITTED');
    expect(unitGroup({ status: 'LD' }, 'status')).toBe('DEAD');
    expect(unitGroup({ status: 'AV', train: 'Q1' }, 'status')).toBe('ON_TRAIN');
    expect(unitGroup({ isFraOverdue: true, isHeavyPool: true }, 'defect')).toBe('FRA');
  });
  it('filters by target shop and by group; routes join present and destination', () => {
    const shop = units.find((u) => u.targetShop).targetShop;
    const m = buildUnitMap(units, { shop });
    expect(m.shown).toBe(units.filter((u) => u.targetShop === shop).length);
    const only = buildUnitMap(units, { mode: 'status', groups: new Set(['ON_TRAIN']) });
    expect(only.places.every((p) => Object.keys(p.counts).join() === 'ON_TRAIN')).toBe(true);
    for (const r of buildUnitMap(units).routes) expect(r.from).not.toEqual(r.to);
  });
  it('station points fall back to the state / province', () => {
    expect(stationPoint('NOWHERE ON').approx).toBe(true);
    expect(stationPoint('NOWHERE ON').pt).toEqual(stationPoint('NOWHERE ON').pt);   // stable offset
    expect(stationPoint('NOWHERE ON').pt).not.toEqual(stationPoint('ELSEWHEREON').pt);
    expect(stationPoint('MOOJAW SK')).toMatchObject({ approx: false, how: 'extra' });
    expect(stationPoint('WAINWRIGHAB')).toMatchObject({ approx: false, how: 'place-prefix' });
    expect(stationPoint('ELKHART IN')).toMatchObject({ approx: false, how: 'place' });
    expect(stationPoint('NOWHERE ON', { 'NOWHERE ON': [45, -80] })).toMatchObject({ pt: [45, -80], how: 'planner' });
    expect(stationPoint('')).toBe(null);
    const [x0, y0, x1, y1] = bounds([[49.9, -97.1], [41.6, -87.7]]);
    expect(x0).toBeLessThan(x1); expect(y0).toBeLessThan(y1);
    expect(project([49, -97])[1]).toBeLessThan(project([41, -97])[1]);
    expect(unproject(project([49.86, -97.04]))).toEqual([49.86, -97.04]);
    const m = buildUnitMap(units);
    expect(m.places.filter((p) => p.approx).length).toBeLessThan(30);   // every station is its own place now
  });
  it('merges locations that would overlap at the zoom, and keeps every unit counted once', () => {
    const { places } = buildUnitMap(units);
    const total = places.reduce((n, p) => n + p.units.length, 0);
    const near = clusterPlaces(places, 0.001);
    expect(near.length).toBe(places.length);
    expect(near.every((c) => c.places.length === 1 && c.key === c.places[0].key)).toBe(true);
    const far = clusterPlaces(places, 1000);
    expect(far.length).toBe(1);
    expect(far[0].n).toBe(total);
    expect(far[0].key.startsWith('cluster:')).toBe(true);
    for (const k of [2, 8, 20]) {
      const cs = clusterPlaces(places, k);
      expect(cs.reduce((n, c) => n + c.n, 0)).toBe(total);
      expect(cs.reduce((n, c) => n + c.places.length, 0)).toBe(places.length);
      for (const c of cs) expect(Object.values(c.counts).reduce((a, b) => a + b, 0)).toBe(c.n);
    }
    const order = MAP_COLOR_MODES.plan.groups.map((g) => g.key);
    for (const c of clusterPlaces(places, 20)) expect(c.places.every((p) => order.indexOf(p.top) >= order.indexOf(c.top))).toBe(true);
  });
});
