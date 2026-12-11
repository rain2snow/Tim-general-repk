// Exact values on the frozen Dec 02 sample: a change in any of them is a behaviour change.
import { describe, it, expect } from 'vitest';
import { StateVault } from '../../src/core/vault.js';
import { buildPlannedCsvString } from '../../src/core/exports.js';
import { plan, baseState } from './helpers.js';

describe('Dec 02 sample plan', () => {
  const p = plan();
  it('allocates 25 slots today and 15 tomorrow (one is inbound to Waterloo)', () => {
    const today = p.units.filter((u) => u.slotAllocated && u.dayBucket === 'DAY_0').length;
    const tomorrow = p.units.filter((u) => u.slotAllocated && u.dayBucket === 'DAY_1').length;
    expect([today, tomorrow]).toEqual([25, 15]);
  });
  it('has the default config hash', () => expect(StateVault.computeConfigHash(baseState())).toBe('#8AC8E13A'));
  it('the hash ignores view-only state and empty overrides', () => {
    expect(StateVault.computeConfigHash({ ...baseState(), etaFilter: new Set(['DAY_0']), unitOverrides: { CN1: {} } })).toBe('#8AC8E13A');
  });
  it('a commitment changes the hash and survives the bundle round trip', () => {
    const st = baseState({ unitOverrides: { CN2323: { confirmedAddressed: true, plannerNote: ' call MAC ' } } });
    const back = StateVault.validateAndParseBundle(JSON.stringify(StateVault.exportBundle(st)));
    expect(back.unitOverrides).toEqual({ CN2323: { confirmedAddressed: true, plannerNote: 'call MAC' } });
    expect(StateVault.computeConfigHash(back)).toBe(StateVault.computeConfigHash(st));
    expect(StateVault.computeConfigHash(st)).not.toBe('#8AC8E13A');
  });
  it('the worklist CSV has a row per unit and an audit stamp', () => {
    const st = { ...baseState(), plannedUnits: p.units, configHash: '#8AC8E13A' };
    const lines = buildPlannedCsvString(st).split('\n');
    expect(lines).toHaveLength(1 + 112 + 1);
    // the stamp contains a comma, so it is quoted like any CSV field (as in the original)
    expect(lines.at(-1)).toBe('"# Anchor: 2026-12-02 | ConfigHash: #8AC8E13A | WinterPriority: ON | Carryover Deducted: Svc=0, Bay=0"');
  });
});
