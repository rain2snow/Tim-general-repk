import { describe, it, expect } from 'vitest';
import { snapshotCommitments, scoreCommitments, countOutcomes, addCheck, missStreak, trackRecord, shopRecord, checkError, describeCheck, buildCommitCheckCsvString, sortedChecks, checkForCompare, shopRecordInOrder } from '../../src/core/commitCheck.js';
import { commitmentIndex, describeOps, diffShared, emptyShared, opError, toShared, fromShared } from '../../src/core/shared.js';
import { IngestEngine } from '../../src/core/ingest.js';
import { StateVault } from '../../src/core/vault.js';
import { nextDayCsv } from '../e2e/fixtures.mjs';
import { plan, baseState } from './helpers.js';

const overrides = { CN2323: { confirmedAddressed: true }, CN5470: { confirmedAddressed: true }, CN3066: { confirmedAddressed: true, plannerNote: 'hold at MAC' }, CN2955: { plannerNote: 'not committed' } };
const log = [
  { at: '2026-12-02T08:00:00Z', by: 'Ann', unit: 'CN2323', kind: 'COMMIT', text: '' },
  { at: '2026-12-02T09:00:00Z', by: 'Bo', unit: 'CN5470', kind: 'COMMIT', text: '' },
  { at: '2026-12-02T10:00:00Z', by: 'Bo', unit: 'CN3066', kind: 'COMMIT', text: '' },
];
const day1 = plan(baseState({ unitOverrides: overrides }));
const snap = snapshotCommitments({ units: day1.units, commitments: commitmentIndex(log), anchorDate: '2026-12-02', fileName: 'Dec 02.xlsx' });
const day2rows = IngestEngine.validateSchema(IngestEngine.parseCsv(nextDayCsv()));
const day2 = plan(baseState({ anchorDate: '2026-12-03', unitOverrides: overrides }), day2rows);
const rec = scoreCommitments(snap, { units: day2.units, shopConfigs: StateVault.cloneFactoryShops(), anchorDate: '2026-12-03', fileName: 'Dec 03.csv', by: 'Cy', at: '2026-12-03T08:15:00Z' });
const byId = Object.fromEntries(rec.results.map((r) => [r.id, r]));

describe('next-day commitment check', () => {
  it('snapshots only the committed units, with who and when', () => {
    expect(snap.items.map((i) => [i.id, i.by, i.at])).toEqual([['CN2323', 'Ann', '2026-12-02T08:00:00Z'], ['CN3066', 'Bo', '2026-12-02T10:00:00Z'], ['CN5470', 'Bo', '2026-12-02T09:00:00Z']]);
    expect(snapshotCommitments({ units: plan().units, commitments: new Map(), anchorDate: '2026-12-02' })).toBeNull();
  });
  it('scores closed (off the report), at shop and missed', () => {
    expect(byId.CN2323.outcome).toBe('CLOSED');
    expect(byId.CN5470.outcome).toBe('AT_SHOP');
    expect(byId.CN3066).toMatchObject({ outcome: 'MISSED', train: 'Q11651-02', note: 'hold at MAC', by: 'Bo' });
    expect(rec).toMatchObject({ fromDate: '2026-12-02', toDate: '2026-12-03', by: 'Cy' });
    expect(countOutcomes(rec.results)).toEqual({ total: 3, CLOSED: 1, AT_SHOP: 1, IN_TRANSIT: 0, MISSED: 1, counted: 3, closeRate: 33, compliance: 67 });
  });
  it('keeps one check per report date, newest 30', () => {
    let checks = {};
    for (let d = 1; d <= 32; d++) checks = addCheck(checks, { ...rec, toDate: `2026-11-${String(d).padStart(2, '0')}`.replace('2026-11-31', '2026-12-01').replace('2026-11-32', '2026-12-02') });
    expect(Object.keys(checks)).toHaveLength(30);
    expect(sortedChecks(checks)[0].toDate).toBe('2026-12-02');
  });
  it('counts how many checks in a row missed a unit', () => {
    const mk = (toDate, outcome) => ({ fromDate: 'x', toDate, results: [{ id: 'CN1', outcome }] });
    let c = addCheck(addCheck(addCheck({}, mk('2026-12-01', 'AT_SHOP')), mk('2026-12-02', 'MISSED')), mk('2026-12-03', 'MISSED'));
    expect(missStreak(c, 'CN1')).toBe(2);
    c = addCheck(c, mk('2026-12-04', 'CLOSED'));
    expect(missStreak(c, 'CN1')).toBe(0);
    expect(missStreak(c, 'CN9')).toBe(0);
  });
  it('gives each planner a track record', () => {
    expect(trackRecord([rec])).toEqual([
      { by: 'Bo', total: 2, CLOSED: 0, AT_SHOP: 1, IN_TRANSIT: 0, MISSED: 1, counted: 2, closeRate: 0, compliance: 50 },
      { by: 'Ann', total: 1, CLOSED: 1, AT_SHOP: 0, IN_TRANSIT: 0, MISSED: 0, counted: 1, closeRate: 100, compliance: 100 }]);
  });
  it('sums closed notes per committed shop, most closed first', () => {
    const rs = [{ targetShop: 'MAC', outcome: 'CLOSED' }, { targetShop: 'SYM', outcome: 'CLOSED' }, { targetShop: 'SYM', outcome: 'CLOSED' }, { targetShop: 'SYM', outcome: 'MISSED' }, { targetShop: 'EDM', outcome: 'AT_SHOP' }, { outcome: 'MISSED' }];
    const r = shopRecord(rs);
    expect(r.map((x) => [x.shop, x.CLOSED, x.total])).toEqual([['SYM', 2, 3], ['MAC', 1, 1], ['EDM', 0, 1], ['No shop', 0, 1]]);
  });
  it('a unit on a train that has not arrived yet is not counted as missed', () => {
    const late = { ...snap, items: snap.items.map((i) => (i.id === 'CN3066' ? { ...i, train: 'Q11651-02' } : i)) };
    const r = scoreCommitments(late, { units: day2.units, shopConfigs: StateVault.cloneFactoryShops(), anchorDate: '2026-12-03', fileName: 'Dec 03.csv', by: 'Cy', at: 'x' });
    expect(r.results.find((x) => x.id === 'CN3066').outcome).toBe('IN_TRANSIT');
    expect(countOutcomes(r.results)).toMatchObject({ IN_TRANSIT: 1, MISSED: 0, counted: 2, closeRate: 50, compliance: 100 });
    expect(missStreak({ a: { toDate: '2026-12-04', results: [{ id: 'X', outcome: 'IN_TRANSIT' }] }, b: { toDate: '2026-12-03', results: [{ id: 'X', outcome: 'MISSED' }] } }, 'X')).toBe(1);
    expect(describeCheck(r)[0].text).toMatch(/1 on a train not arrived yet \(not counted\)/);
    expect(checkError('2026-12-03', r)).toBe('');
  });
  it('is shared, validated and logged once', () => {
    expect(checkError('2026-12-03', rec)).toBe('');
    expect(checkError('latest', rec)).toMatch(/report date/);
    expect(checkError('2026-12-03', { ...rec, results: [{ id: 'CN1', outcome: 'LOST' }] })).toMatch(/outcome/);
    expect(opError({ coll: 'checks', key: '2026-12-03', value: rec })).toBe('');
    const st = { rawRows: [], unitOverrides: {}, shopConfigs: StateVault.cloneFactoryShops(), commitmentChecks: { '2026-12-03': rec } };
    expect(fromShared(toShared(st)).commitmentChecks).toEqual(st.commitmentChecks);
    const ops = diffShared(emptyShared(), toShared(st)).filter((o) => o.coll === 'checks');
    const entries = describeOps(ops, emptyShared());
    expect(entries[0]).toEqual({ unit: null, kind: 'CHECK', text: 'Next-day check of Dec 2 commitments against the Dec 3 report: 1 closed, 1 at shop, 1 missed (33% closed)' });
    expect(entries.slice(1).map((e) => [e.unit, e.kind])).toEqual([['CN2323', 'CHECK_CLOSED'], ['CN3066', 'CHECK_MISSED'], ['CN5470', 'CHECK_AT_SHOP']]);
    expect(entries[2].text).toMatch(/^Dec 2 commitment \(committed by Bo\) on the Dec 3 report: missed, still on the report at /);
    expect(describeOps([{ coll: 'checks', key: '2026-12-03', value: rec }], toShared(st))).toEqual([]);
  });
  it('exports a CSV row per scored commitment', () => {
    const lines = buildCommitCheckCsvString([rec], 'stamp').split('\n');
    expect(lines[0]).toMatch(/^CHECK_DATE,COMMITTED_ON,UNIT_ID,COMMITTED_BY/);
    expect(lines[1]).toMatch(/^2026-12-03,2026-12-02,CN2323,Ann,2026-12-02T08:00:00Z,[A-Z]*,.*,Closed,Q14651-01,MESSITER BC,Off the report,,,TRAIL - TRUCK HUNTING ABOVE 40 MPH MORE,$/);
    // the train and place when committed and the defect are kept on the check, so the audit can show them after the unit closes
    expect(rec.results.find((r) => r.id === 'CN2323')).toMatchObject({ commitTrain: 'Q14651-01', commitWhere: expect.any(String), defect: expect.stringMatching(/TRUCK HUNTING/) });
    expect(lines).toHaveLength(5);
    expect(lines.at(-1)).toMatch(/1 closed, 1 at shop, 1 missed, 0 train not arrived \(33% closed\) \| stamp/);
  });
});

describe('closed v committed by shop for Compare', () => {
  const checks = {
    '2026-12-03': { fromDate: '2026-12-02', toDate: '2026-12-03', fromFile: 'A.xlsx', toFile: 'B.csv', results: [{ targetShop: 'MAC', outcome: 'CLOSED' }, { targetShop: 'WCT', outcome: 'MISSED' }, { targetShop: 'SYM', outcome: 'CLOSED' }, { targetShop: null, outcome: 'CLOSED' }] },
    '2026-12-04': { fromDate: '2026-12-03', toDate: '2026-12-04', fromFile: 'B.csv', toFile: 'C.csv', results: [] }
  };
  it('picks the check that scored File A against File B, else the one ending on File B', () => {
    expect(checkForCompare(checks, 'A.xlsx', 'B.csv').toDate).toBe('2026-12-03');
    expect(checkForCompare(checks, 'other.xlsx', 'C.csv').toDate).toBe('2026-12-04');
    expect(checkForCompare(checks, 'A.xlsx', 'Z.csv')).toBe(null);
  });
  it('lists shops in the given order, unknown shops last', () => {
    expect(shopRecordInOrder(checks['2026-12-03'].results, ['WCT', 'SYM', 'MAC']).map((r) => r.shop)).toEqual(['WCT', 'SYM', 'MAC', 'No shop']);
  });
});
