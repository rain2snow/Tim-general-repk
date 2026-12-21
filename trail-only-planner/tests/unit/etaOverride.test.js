import { describe, it, expect } from 'vitest';
import { plan, baseState } from './helpers.js';
import { opError, describeOverride, toShared, fromShared } from '../../src/core/shared.js';
import { StateVault } from '../../src/core/vault.js';
import { formatEmailEtaText, formatArrivalBadge } from '../../src/core/format.js';

const withEta = (o) => plan(baseState({ unitOverrides: o }));

describe('manual ETA window override', () => {
  it('moves a unit to the day the planner picks', () => {
    const before = plan().byId.get('CN2244');
    expect(before.dayBucket).toBe('DAY_3');
    const u = withEta({ CN2244: { etaWindowOverride: 'DAY_1' } }).byId.get('CN2244');
    expect(u.dayBucket).toBe('DAY_1');
    expect(u.etaWindowKey).toBe('DAY_1');
    expect(u.etaOffsetDays).toBe(1);
    expect(u.etaOffsetDaysReport).toBe(3);
    expect(u.slotAllocated).toBe(true);
    expect(formatEmailEtaText(u)).toMatch(/^Tomorrow \(\+1d\) \(set by planner; report ETA /);
    expect(formatArrivalBadge(u)).toMatch(/✎ Tomorrow/);
  });
  it('4d+ Watch takes the unit out of the slots, even at the shop; a late train can be brought into the window', () => {
    const p = withEta({ CN3066: { etaWindowOverride: 'EXT_4P' }, CN2832: { etaWindowOverride: 'DAY_2' } });
    const a = p.byId.get('CN3066');
    expect(a.dayBucket).toBe('EXT_4P');
    expect(a.slotAllocated).toBe(false);
    const b = p.byId.get('CN2832');
    expect(b.dayBucket).toBe('DAY_2');
    expect(b.etaWindowKey).toBe('DAY_2');
  });
  it('without an override nothing changes on the unit', () => {
    const u = plan().byId.get('CN2244');
    expect('etaOverride' in u).toBe(false);
    expect('etaOffsetDaysReport' in u).toBe(false);
  });
  it('is validated, logged, shared and kept in the bundle', () => {
    expect(opError({ coll: 'overrides', key: 'CN1', value: { etaWindowOverride: 'DAY_9' } })).toMatch(/etaWindowOverride/);
    expect(opError({ coll: 'overrides', key: 'CN1', value: { etaWindowOverride: 'DAY_1' } })).toBe('');
    expect(describeOverride('CN1', {}, { etaWindowOverride: 'DAY_0' })).toEqual([{ unit: 'CN1', kind: 'ETA', text: 'Set the ETA window on CN1 to Today (0d)' }]);
    expect(describeOverride('CN1', { etaWindowOverride: 'DAY_0' }, {})[0].text).toBe("Returned CN1 to the report's ETA");
    expect(StateVault.cleanOverrides({ CN1: { etaWindowOverride: 'DAY_2' }, CN2: { etaWindowOverride: 'BAD' } })).toEqual({ CN1: { etaWindowOverride: 'DAY_2' } });
    const st = baseState({ unitOverrides: { CN1: { etaWindowOverride: 'DAY_2' } } });
    const back = StateVault.validateAndParseBundle(JSON.stringify(StateVault.exportBundle(st)), false, '2026-12-02');
    expect(back.unitOverrides.CN1.etaWindowOverride).toBe('DAY_2');
    expect(fromShared(toShared(st)).unitOverrides.CN1.etaWindowOverride).toBe('DAY_2');
  });
});
