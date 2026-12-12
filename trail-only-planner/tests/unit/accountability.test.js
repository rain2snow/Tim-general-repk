import { describe, it, expect } from 'vitest';
import { buildAccountability, buildAccountabilityCsvString, isPriorityUnit } from '../../src/core/accountability.js';
import { StateVault } from '../../src/core/vault.js';
import { plan, baseState } from './helpers.js';

describe('commitment accountability', () => {
  const overrides = { CN5470: { confirmedAddressed: true }, CN2821: { confirmedAddressed: true, plannerNote: 'MAC to fix' }, CN0001: { confirmedAddressed: true }, CN2955: { plannerNote: 'no commitment' } };
  const p = plan(baseState({ unitOverrides: overrides }));
  const log = [
    { at: '2026-12-02T08:00:00Z', by: 'Ann', unit: 'CN5470', kind: 'COMMIT', text: '' },
    { at: '2026-12-02T09:00:00Z', by: 'Bo', unit: 'CN2821', kind: 'COMMIT', text: '' },
    { at: '2026-12-01T09:00:00Z', by: 'Ann', unit: 'CN0001', kind: 'COMMIT', text: '' },
  ];
  const acc = buildAccountability({ units: p.units, overrides, log, shopConfigs: StateVault.cloneFactoryShops(), now: Date.parse('2026-12-02T12:00:00Z') });

  it('scores each commitment: open, at the target shop, or cleared from the report', () => {
    expect(acc.commitments.map((c) => [c.id, c.by, c.status, c.ageHours])).toEqual([
      ['CN2821', 'Bo', 'OPEN', 3], ['CN5470', 'Ann', 'AT_SHOP', 4], ['CN0001', 'Ann', 'CLEARED', 27]]);
    expect(acc.counts).toMatchObject({ committed: 3, open: 1, atShop: 1, cleared: 1 });
  });
  it('lists priority units nobody owns, FRA overdue first', () => {
    expect(acc.unowned.every(isPriorityUnit)).toBe(true);
    expect(acc.unowned.some((u) => u.id === 'CN2821')).toBe(false);
    expect(acc.unowned.slice(0, 3).map((u) => u.id)).toEqual(['CN2323', 'CN2955', 'CN8332']);
    expect(acc.counts.unownedFra).toBe(3);
  });
  it('summarises per planner', () => expect(acc.people).toEqual([
    { by: 'Ann', open: 0, atShop: 1, cleared: 1, total: 2 }, { by: 'Bo', open: 1, atShop: 0, cleared: 0, total: 1 }]));
  it('a commitment made before logging started shows as not recorded', () => {
    const a = buildAccountability({ units: p.units, overrides, log: [], shopConfigs: StateVault.cloneFactoryShops() });
    expect(a.people).toEqual([{ by: 'Not recorded', open: 1, atShop: 1, cleared: 1, total: 3 }]);
  });
  it('exports a CSV row per commitment and per unowned unit', () => {
    const lines = buildAccountabilityCsvString(acc, 'stamp').split('\n');
    expect(lines[0]).toMatch(/^UNIT_ID,COMMITTED_BY,COMMITTED_AT/);
    expect(lines[1]).toBe('CN2821,Bo,2026-12-02T09:00:00Z,3,"Open, not at shop yet",MAC,Work at Dest Shop,Scheduled Inspection,Montreal Taschereau (MONTASYARQC),M36921-02,36,true,MAC to fix');
    expect(lines).toHaveLength(1 + 3 + acc.unowned.length + 1);
    expect(lines.at(-1)).toMatch(/^"# Commitment Accountability \| 3 committed/);
  });
});
