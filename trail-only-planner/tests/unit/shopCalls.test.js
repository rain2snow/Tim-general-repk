import { describe, it, expect } from 'vitest';
import { callKeys, buildCall, lockCommitments, lockDrift, markCall, callsError, describeCalls, buildCommitmentEmailHtml, lockMailboxes, buildLockCsvString, trimCalls } from '../../src/core/shopCalls.js';
import { opError, describeOps, toShared, fromShared, emptyShared } from '../../src/core/shared.js';
import { StateVault } from '../../src/core/vault.js';
import { plan, baseState } from './helpers.js';

const ov = { CN3066: { confirmedAddressed: true, plannerNote: 'pit 2' }, CN2949: { confirmedAddressed: true }, CN2821: { confirmedAddressed: true } };
const st = baseState({ unitOverrides: ov }), p = plan(st), ctx = { ...st, units: p.units };
const commitments = new Map([['CN3066', { by: 'Ann', at: '2026-12-02T08:00:00Z' }]]);

describe('shop calls', () => {
  it('calls each shop once, WCT + KIR together', () => expect(callKeys()).toEqual(['SYM', 'MAC', 'EDM', 'THO', 'TAS', 'CHI', 'PRO', 'MEM', 'PRG', 'WRL']));
  it('splits a shop into at the shop, inbound by train and nearby line point units', () => {
    const c = buildCall('SYM', ctx);
    expect(c.atShop.map((u) => u.id)).toEqual(['CN3066', 'CN3942', 'CN2306']);
    expect(c.inbound.map((u) => u.id)).toContain('CN2949');
    expect(c.inbound.every((u) => u.train)).toBe(true);
    expect(c.vicinity.length).toBe(5);
    expect(c.vicinity[0].shopTruckEligible).toBe(true);
    expect(c.committed).toBe(2);
    const chi = buildCall('CHI', ctx);
    expect(new Set(chi.inbound.map((u) => u.targetShop))).toEqual(new Set(['WCT', 'KIR']));
  });
  it('every unit with a shop is in exactly one call', () => {
    const ids = callKeys().flatMap((k) => { const c = buildCall(k, ctx); return [...c.atShop, ...c.inbound, ...c.vicinity].map((u) => u.id); });
    expect(ids.length).toBe(new Set(ids).size);
    expect(ids.length).toBe(p.units.filter((u) => u.targetShop).length);
  });
  it('marks calls done and locks in the commitments', () => {
    let rec = markCall(null, '2026-12-02', 'SYM', { by: 'Ann', at: 't1' });
    rec = markCall(rec, '2026-12-02', 'MAC', { by: 'Ann', at: 't2' });
    expect(Object.keys(rec.shops)).toEqual(['SYM', 'MAC']);
    expect(markCall(rec, '2026-12-02', 'MAC', { done: false }).shops.MAC).toBeUndefined();
    const lock = lockCommitments({ units: p.units, commitments, anchorDate: '2026-12-02', fileName: 'f.xlsx', by: 'Ann', at: '2026-12-02T15:00:00Z' });
    expect(lock.items.map((i) => i.id)).toEqual(['CN2821', 'CN2949', 'CN3066']);
    expect(lock.items.find((i) => i.id === 'CN2949').train).toBeTruthy();
    expect(lockDrift(lock, plan(baseState({ unitOverrides: { ...ov, CN5470: { confirmedAddressed: true }, CN2821: {} } })).units)).toEqual({ added: ['CN5470'], removed: ['CN2821'] });
    const full = { ...rec, lock };
    expect(callsError('2026-12-02', full)).toBe('');
    expect(opError({ coll: 'calls', key: '2026-12-02', value: { shops: {} } })).toMatch(/date/);
    expect(describeCalls('2026-12-02', null, rec).map((e) => e.text)).toEqual(['Shop call with SYM done (Dec 2 report)', 'Shop call with MAC done (Dec 2 report)']);
    expect(describeCalls('2026-12-02', rec, full).map((e) => e.text)).toEqual(['Locked in 3 commitment(s) for the Dec 2 report and sent the summary']);
    const back = fromShared(toShared({ ...st, shopCalls: { '2026-12-02': full } }));
    expect(back.shopCalls['2026-12-02'].lock.items).toHaveLength(3);
    expect(describeOps([{ coll: 'calls', key: '2026-12-02', value: full }], emptyShared())).toHaveLength(3);
    const shops = StateVault.cloneFactoryShops();
    const html = buildCommitmentEmailHtml(lock, { units: p.units, shopConfigs: shops, anchorDate: '2026-12-02', calls: full });
    expect(html).toMatch(/SYM — Winnipeg Symington \(2\)/);
    expect(html).toMatch(/CN3066.*pit 2.*Ann/s);
    expect(html).toMatch(/not counted as missed/);
    expect(lockMailboxes(lock, shops)).toBe('SYM-LRC; MACLRC');
    expect(buildLockCsvString(lock, { units: p.units, anchorDate: '2026-12-02' }).split('\n')).toHaveLength(5);
  });
  it('keeps the newest 30 days', () => {
    const many = {}; for (let d = 1; d <= 31; d++) many[`2026-10-${String(d).padStart(2, '0')}`] = { date: 'x', shops: {} };
    many['2026-11-01'] = { date: 'x', shops: {} };
    expect(Object.keys(trimCalls(many))).toHaveLength(30);
  });
});
