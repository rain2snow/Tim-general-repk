import { describe, it, expect } from 'vitest';
import { toShared, fromShared, diffShared, applyOps, opError, describeOps, describeOverride, commitmentIndex, unitHistory, mergeLogs, emptyShared, rebaseReportOps } from '../../src/core/shared.js';
import { StateVault } from '../../src/core/vault.js';
import { sampleRows } from './helpers.js';

const app = (over = {}) => ({ fileName: 'r.xlsx', rawRows: sampleRows().slice(0, 3), anchorDate: '2026-12-02', winterPriorityActive: true, shopConfigs: StateVault.cloneFactoryShops(), unitOverrides: {}, previousPlan: null, ...over });

describe('shared state', () => {
  it('round-trips the app state', () => {
    const st = app({ unitOverrides: { CN1: { confirmedAddressed: true } }, previousPlan: { anchorDate: '2026-12-01', plannedUnits: [] } });
    const back = fromShared(toShared(st));
    expect(back).toEqual({ fileName: 'r.xlsx', rawRows: st.rawRows, anchorDate: '2026-12-02', winterPriorityActive: true, shopConfigs: st.shopConfigs, unitOverrides: st.unitOverrides, previousPlan: st.previousPlan, commitmentChecks: {}, shopCalls: {}, previousReport: null });
  });
  it('diffs one op per changed key and applies idempotently', () => {
    const a = toShared(app()), b = toShared(app({ unitOverrides: { CN1: { confirmedAddressed: true } }, winterPriorityActive: false }));
    b.shops.SYM.carryoverOccupied = 2;
    const ops = diffShared(a, b);
    expect(ops.map((o) => `${o.coll}:${o.key}`)).toEqual(['settings:winterPriorityActive', 'shops:SYM', 'overrides:CN1']);
    expect(applyOps(a, ops)).toEqual(b);
    expect(applyOps(applyOps(a, ops), ops)).toEqual(b);
    expect(diffShared(b, a).find((o) => o.coll === 'overrides')).toEqual({ coll: 'overrides', key: 'CN1', value: null });
  });
  it('merges two planners editing different units', () => {
    const base = toShared(app());
    const mine = diffShared(base, toShared(app({ unitOverrides: { CN1: { confirmedAddressed: true } } })));
    const theirs = applyOps(base, [{ coll: 'overrides', key: 'CN2', value: { plannerNote: 'x' } }]);
    expect(Object.keys(applyOps(theirs, mine).overrides).sort()).toEqual(['CN1', 'CN2']);
  });
  it('validates ops', () => {
    expect(opError({ coll: 'overrides', key: 'CN1', value: { confirmedAddressed: true } })).toBe('');
    expect(opError({ coll: 'overrides', key: 'CN1', value: null })).toBe('');
    expect(opError({ coll: 'nope', key: 'x', value: 1 })).toMatch(/Unknown collection/);
    expect(opError({ coll: 'shops', key: 'FAKE', value: {} })).toMatch(/Unknown shop/);
    expect(opError({ coll: 'shops', key: 'SYM', value: { ...StateVault.cloneFactoryShops().SYM, dailyServiceCap: -1 } })).toMatch(/dailyServiceCap/);
    expect(opError({ coll: 'overrides', key: 'CN1', value: { manualShopOverride: 'XYZ' } })).toMatch(/manualShopOverride/);
    expect(opError({ coll: 'settings', key: 'anchorDate', value: '12/02/2026' })).toMatch(/YYYY-MM-DD/);
    expect(opError({ coll: 'report', key: 'current', value: { fileName: 'a', rows: [['x']] } })).toMatch(/17 text cells/);
    expect(opError({ coll: 'report', key: 'previous', value: { fileName: 'a', anchorDate: '2026-12-01', rows: [] } })).toBe('');
    expect(opError({ coll: 'report', key: 'older', value: { fileName: 'a', rows: [] } })).toMatch(/current" or "previous/);
    expect(describeOps([{ coll: 'report', key: 'previous', value: { fileName: 'a', rows: [] } }], emptyShared())).toEqual([]);
    expect(opError({ coll: 'audit', key: 'previousPlan', value: { anchorDate: '2026-12-01' } })).toBe('');
  });
});

describe('accountability log', () => {
  it('describes each override change', () => {
    expect(describeOverride('CN1', {}, { confirmedAddressed: true, plannerNote: 'call MAC' }).map((e) => [e.kind, e.text])).toEqual([
      ['COMMIT', 'Committed to address CN1'], ['NOTE', 'Note on CN1: "call MAC"']]);
    expect(describeOverride('CN1', { confirmedAddressed: true, holdInYardIntercept: true }, { manualShopOverride: 'MAC' }).map((e) => e.kind)).toEqual(['UNCOMMIT', 'HOLD_UNDO', 'SHOP']);
    expect(describeOverride('CN1', { verifiedQuickFix: true }, undefined).map((e) => e.text)).toEqual(['Put CN1 back on the SAP -MORE hold']);
  });
  it('describes capacity, settings, report and audit changes', () => {
    const a = toShared(app()), b = toShared(app({ anchorDate: '2026-12-03', fileName: 'next.xlsx', previousPlan: { anchorDate: '2026-12-02' } }));
    b.shops.SYM.carryoverOccupied = 2; b.shops.MEM.lvvrCertified = true;
    expect(describeOps(diffShared(a, b), a).map((e) => e.text)).toEqual([
      'Loaded report next.xlsx (3 rows)', 'Shift date 2026-12-02 → 2026-12-03', 'MEM: LVVR capable no → yes', 'SYM: service carryover 0 → 2',
      'Set the 2026-12-02 plan as the baseline for the shift compliance audit']);
  });
  it('knows who holds each commitment, newest first per unit', () => {
    const log = [
      { at: '2026-12-02T10:00:00Z', by: 'Ann', unit: 'CN1', kind: 'COMMIT' },
      { at: '2026-12-02T11:00:00Z', by: 'Bo', unit: 'CN1', kind: 'UNCOMMIT' },
      { at: '2026-12-02T12:00:00Z', by: 'Cy', unit: 'CN1', kind: 'COMMIT' },
      { at: '2026-12-02T09:00:00Z', by: 'Ann', unit: 'CN2', kind: 'COMMIT' },
      { at: '2026-12-02T13:00:00Z', by: 'Ann', unit: 'CN3', kind: 'UNCOMMIT' },
    ];
    const idx = commitmentIndex(log);
    expect([...idx.entries()]).toEqual([['CN2', { by: 'Ann', at: '2026-12-02T09:00:00Z' }], ['CN1', { by: 'Cy', at: '2026-12-02T12:00:00Z' }]]);
    expect(unitHistory(log, 'CN1').map((e) => e.by)).toEqual(['Cy', 'Bo', 'Ann']);
  });
  it('merges logs by id, oldest first, capped', () => {
    const a = [{ id: 'x', at: '2' }, { id: 'y', at: '1' }], b = [{ id: 'x', at: '2' }, { id: 'z', at: '3' }];
    expect(mergeLogs(a, b).map((e) => e.id)).toEqual(['y', 'x', 'z']);
    expect(mergeLogs(a, b, 2).map((e) => e.id)).toEqual(['x', 'z']);
  });
  it('an empty state has every collection', () => expect(Object.keys(emptyShared())).toEqual(['report', 'settings', 'shops', 'overrides', 'audit', 'checks', 'calls']));
});

describe('report replaced on the server (Compare 2 Reports)', () => {
  const rep = (day) => ({ fileName: `Report-Dec ${day} 2026.csv`, rows: [] });
  const server = { ...emptyShared(), report: { current: rep('21'), previous: { ...rep('19'), anchorDate: '2026-12-19' } }, settings: { anchorDate: '2026-12-21' } };
  const load = (prevDay) => [
    { coll: 'report', key: 'current', value: rep('22') },
    { coll: 'report', key: 'previous', value: { ...rep(prevDay), anchorDate: `2026-12-${prevDay}` } },
    { coll: 'settings', key: 'anchorDate', value: '2026-12-22' },
  ];
  it('keeps the report the site had as previous when the loading window was behind', () => {
    const out = applyOps(server, rebaseReportOps(server, load('19')));
    expect(out.report.previous).toMatchObject({ fileName: 'Report-Dec 21 2026.csv', anchorDate: '2026-12-21' });
    expect(out.report.current.fileName).toBe('Report-Dec 22 2026.csv');
  });
  it('leaves an up-to-date window, a same-day reload and other changes alone', () => {
    const upToDate = load('21');
    expect(rebaseReportOps(server, upToDate)).toBe(upToDate);
    const sameDay = [{ coll: 'report', key: 'current', value: rep('21b') }];
    expect(rebaseReportOps(server, sameDay)).toBe(sameDay);
    const other = [{ coll: 'overrides', key: 'CN1', value: { confirmedAddressed: true } }];
    expect(rebaseReportOps(server, other)).toBe(other);
    expect(rebaseReportOps(null, load('19'))).toEqual(load('19'));
  });
  it('does not make a later report previous when an older one is loaded on purpose', () => {
    const back = [{ coll: 'report', key: 'current', value: rep('20') }, { coll: 'settings', key: 'anchorDate', value: '2026-12-20' }];
    expect(rebaseReportOps(server, back)).toBe(back);
  });
});
