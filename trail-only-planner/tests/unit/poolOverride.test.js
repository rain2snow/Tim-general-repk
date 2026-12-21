import { describe, it, expect } from 'vitest';
import { plan, baseState } from './helpers.js';
import { opError, describeOverride } from '../../src/core/shared.js';
import { StateVault } from '../../src/core/vault.js';

describe('manual plan override (Service Pit / Heavy Bay)', () => {
  it('moves a unit to the Heavy Bay: pool, plan action and LRC section', () => {
    const before = plan().byId.get('CN2944');
    expect(before.slotPool).toBe('SERVICE_TRACK');
    expect(before.action).toBe('STAGE_SERVICE_TRACK');
    const p = plan(baseState({ unitOverrides: { CN2944: { poolOverride: 'HEAVY' } } }));
    const u = p.byId.get('CN2944');
    expect(u.slotPool).toBe('HEAVY_BAY');
    expect(u.isHeavyPool).toBe(true);
    expect(u.action).toBe('STAGE_SHOP_BAY');
    expect(u.poolKey).toBe('SEC_B');
    expect(u.poolOverride).toBe('HEAVY');
    expect(p.shopStats.SYM.usedHeavy).toBe(plan().shopStats.SYM.usedHeavy + 1);
    expect('poolOverride' in before).toBe(false);
  });
  it('moves a heavy unit to the Service Pit', () => {
    const heavy = plan().units.find((u) => u.isHeavyPool && u.action === 'STAGE_SHOP_BAY');
    const u = plan(baseState({ unitOverrides: { [heavy.id]: { poolOverride: 'SERVICE' } } })).byId.get(heavy.id);
    expect(u.slotPool).toBe('SERVICE_TRACK');
    expect(u.action).toBe('STAGE_SERVICE_TRACK');
    expect(u.poolKey).toBe('SEC_A');
  });
  it('is validated, logged and kept', () => {
    expect(opError({ coll: 'overrides', key: 'CN1', value: { poolOverride: 'PIT' } })).toMatch(/poolOverride/);
    expect(describeOverride('CN1', {}, { poolOverride: 'HEAVY' })).toEqual([{ unit: 'CN1', kind: 'PLAN', text: 'Planned CN1 for the Heavy Bay' }]);
    expect(StateVault.cleanOverrides({ CN1: { poolOverride: 'SERVICE' }, CN2: { poolOverride: 'X' } })).toEqual({ CN1: { poolOverride: 'SERVICE' } });
    const st = baseState({ unitOverrides: { CN1: { poolOverride: 'HEAVY' } } });
    expect(StateVault.validateAndParseBundle(JSON.stringify(StateVault.exportBundle(st)), false, '2026-12-02').unitOverrides.CN1.poolOverride).toBe('HEAVY');
  });
});
