import { describe, it, expect } from 'vitest';
import { toShared, fromShared, diffState, applyOps, describeOp, describeOps, emptyState, same, opError } from '../../src/core/changes.js';
import { clonePlan, normalizeStation } from '../../src/core/planEdit.js';
import { loadData } from '../fixtures/snapshotRows.js';

const plan = loadData('static-plan.json');
const place = (k) => String(k).replace('|', ', ');

function brantford(req) {
  const p = clonePlan(plan);
  const i = p.plan.findIndex((s) => s.k === 'BRANTFORD|ON');
  const t = p.plan[i].trains.map((x) => ({ ...x, types: x.types.map((y) => [...y]) }));
  t[0].types[0][1] = req;
  p.plan[i] = normalizeStation({ ...p.plan[i], trains: t }, p.plan[i].required);
  return p;
}

const session = () => ({
  settings: { theme: 'dark', demandDay: 2 },
  plan: { ...brantford(1), shops: plan.shops },
  assignments: { CN4138: { k: 'HALIFAX|NS', note: 'cover', at: '2026-12-06T10:00:00Z', from: 'HALIFAX|NS' }, CN5000: { k: '', note: '', at: '2026-12-06T10:01:00Z' } },
  deadheads: { CN2: { to: 'EDMONTON|AB', eta: '14:00', note: 'A461', at: '2026-12-06T08:00:00Z' } },
  consists: [{ id: 'C2', name: 'C2', k: 'TASCHEREAU|QC', job: '', units: ['CN9', 'CN8'], note: '' }, { id: 'C1', name: 'Hump', k: 'MACMILLAN|ON', job: 'HUMP0', units: ['CN7'], note: '' }],
  swaps: [{ id: 'W1', hub: 'EDM', point: 'HINTON|AB', base: 'EDMONTON|AB', toHub: ['CN3'], toPoint: ['CN4'], eta: '', note: '' }],
  actionPlans: { 'short:EDMONTON|AB': 'send 2 SD40', 'short:EDMONTON|AB:done': '1' },
  snapshot: { meta: {}, fleet: [] },
});

describe('shared state shape', () => {
  it('keeps only the shared part, keyed by id, and comes back in the app shape', () => {
    const s = toShared(session());
    expect(Object.keys(s).sort()).toEqual(['actionPlans', 'assignments', 'consists', 'deadheads', 'plan', 'swaps']);
    expect(s.plan.shops).toBeUndefined();   // shops are built in, not shared
    expect(Object.keys(s.consists)).toEqual(['C2', 'C1']);
    const back = fromShared(s);
    expect(back.consists.map((c) => c.id)).toEqual(['C1', 'C2']);
    expect(back.swaps[0].toHub).toEqual(['CN3']);
    expect(back.assignments).toEqual(session().assignments);
    expect(same(toShared(back), s)).toBe(true);
  });

  it('is a copy: changing the app afterwards does not change it', () => {
    const sess = session();
    const s = toShared(sess);
    sess.assignments.CN4138.k = 'X';
    sess.consists[0].units.push('CN1');
    expect(s.assignments.CN4138.k).toBe('HALIFAX|NS');
    expect(s.consists.C2.units).toEqual(['CN9', 'CN8']);
  });

  it('treats a missing state as empty', () => {
    expect(fromShared(null)).toEqual({ plan: null, assignments: {}, deadheads: {}, consists: [], swaps: [], actionPlans: {} });
  });
});

describe('diff and apply', () => {
  const a = toShared(session());
  const edit = () => {
    const s = session();
    s.plan = null;                                                    // back to built-in
    delete s.assignments.CN5000;                                      // undo
    s.assignments.CN6000 = { k: 'TORONTO|ON', note: '', at: 'x' };    // new
    s.deadheads.CN2 = { ...s.deadheads.CN2, eta: '16:00' };           // changed
    s.consists = s.consists.filter((c) => c.id !== 'C2');             // dissolved
    s.actionPlans = { 'short:EDMONTON|AB': 'send 3 SD40' };           // edited, reopened
    return toShared(s);
  };

  it('finds one op per changed key and nothing for an unchanged state', () => {
    expect(diffState(a, toShared(session()))).toEqual([]);
    const ops = diffState(a, edit());
    expect(ops.map((o) => `${o.coll}:${o.key}:${o.value === null ? 'del' : 'set'}`).sort()).toEqual([
      'actionPlans:short:EDMONTON|AB:done:del', 'actionPlans:short:EDMONTON|AB:set', 'assignments:CN5000:del', 'assignments:CN6000:set',
      'consists:C2:del', 'deadheads:CN2:set', 'plan:plan:del',
    ]);
  });

  it('ignores key order', () => {
    const b = toShared(session());
    b.assignments.CN4138 = { from: 'HALIFAX|NS', at: '2026-12-06T10:00:00Z', note: 'cover', k: 'HALIFAX|NS' };
    expect(diffState(a, b)).toEqual([]);
  });

  it('round-trips: applying the diff to the old state gives the new one', () => {
    const b = edit();
    expect(same(applyOps(a, diffState(a, b)), b)).toBe(true);
    expect(same(applyOps(b, diffState(b, a)), a)).toBe(true);
    expect(same(applyOps(emptyState(), diffState(emptyState(), a)), a)).toBe(true);
  });

  it('is idempotent and leaves its input alone', () => {
    const before = JSON.stringify(a);
    const ops = diffState(a, edit());
    const once = applyOps(a, ops);
    expect(applyOps(once, ops)).toEqual(once);
    expect(JSON.stringify(a)).toBe(before);
  });

  it('keeps other dispatchers’ keys: ops only touch what changed', () => {
    const theirs = applyOps(a, [{ coll: 'assignments', key: 'CN7777', value: { k: 'MONCTON|NB', note: '', at: 'y' } }]);
    const merged = applyOps(theirs, diffState(a, edit()));
    expect(merged.assignments.CN7777.k).toBe('MONCTON|NB');
    expect(merged.assignments.CN6000.k).toBe('TORONTO|ON');
    expect(merged.assignments.CN5000).toBeUndefined();
  });
});

describe('op validation', () => {
  it('accepts every kind of op the client sends', () => {
    diffState(emptyState(), toShared(session())).forEach((op) => expect(opError(op)).toBe(''));
    diffState(toShared(session()), emptyState()).forEach((op) => expect(opError(op)).toBe(''));
  });
  it('rejects unknown collections and malformed values', () => {
    expect(opError({ coll: 'secrets', key: 'x', value: 1 })).toMatch(/Unknown collection/);
    expect(opError({ coll: 'plan', key: 'plan', value: { nope: 1 } })).toMatch(/plan/);
    expect(opError({ coll: 'actionPlans', key: 'theme', value: 'dark' })).toMatch(/actionPlans/);
    expect(opError({ coll: 'consists', key: 'C1', value: { id: 'C2' } })).toMatch(/id must match/);
    expect(opError({ coll: 'assignments', key: '', value: {} })).toMatch(/bad key/);
    expect(opError('x')).toMatch(/object/);
  });
});

describe('change log lines', () => {
  const ctx = { place, hubName: (id) => ({ EDM: 'Edmonton', WAT: 'Waterloo' }[id] || id), builtinPlan: plan };
  const s = toShared(session());
  const line = (coll, key, value, prev = s) => describeOp({ coll, key, value }, prev, ctx);

  it('names assignments, releases and undos', () => {
    expect(line('assignments', 'CN1', { k: 'EDMONTON|AB', note: 'cover A461' })).toBe('Assigned CN1 to EDMONTON, AB · cover A461');
    expect(line('assignments', 'CN1', { k: '', note: '' })).toBe('Released CN1');
    expect(line('assignments', 'CN4138', null)).toBe('Undid assignment of CN4138');
    expect(line('assignments', 'CN5000', null)).toBe('Undid release of CN5000');
  });

  it('names deadheads, consists and swap plans', () => {
    expect(line('deadheads', 'CN2', { to: 'EDMONTON|AB', eta: '12/07 14:00', note: 'A461' })).toBe('Deadhead CN2 → EDMONTON, AB ETA 12/07 14:00 · A461');
    expect(line('deadheads', 'CN2', null)).toBe('Cancelled deadhead CN2');
    expect(line('consists', 'C1', { id: 'C1', name: 'C1', k: 'MACMILLAN|ON', units: ['CN7', 'CN6'] })).toBe('Consist C1 at MACMILLAN, ON: CN7+CN6');
    expect(line('consists', 'C1', null)).toBe('Dissolved consist Hump');
    expect(line('swaps', 'W2', { id: 'W2', point: 'HINTON|AB', base: 'EDMONTON|AB', toHub: ['CN3'], toPoint: [], eta: '' }))
      .toBe('Swap plan W2: HINTON, AB ⇄ EDMONTON, AB · to shop CN3 · back —');
    expect(line('swaps', 'W1', null)).toBe('Cancelled swap plan W1');
  });

  it('names action-plan notes and done flags', () => {
    expect(line('actionPlans', 'short:EDMONTON|AB', 'send 2 SD40')).toBe('Plan note on shortage at EDMONTON, AB: send 2 SD40');
    expect(line('actionPlans', 'short:EDMONTON|AB', null)).toBe('Cleared plan note on shortage at EDMONTON, AB');
    expect(line('actionPlans', 'insp:CN3@HINTON|AB:done', '1')).toBe('Marked done: inspection of CN3 at HINTON, AB');
    expect(line('actionPlans', 'dead:CN9:done', null)).toBe('Reopened: dead unit CN9');
    expect(line('actionPlans', 'xfer:EDM>WAT', 'ok')).toBe('Plan note on hub transfer Edmonton → Waterloo: ok');
    expect(line('actionPlans', 'retask:CN1@HINTON|AB', 'x'.repeat(300))).toHaveLength('Plan note on re-task of CN1 at HINTON, AB: '.length + 200);
  });

  it('summarises captive-plan edits against the plan before', () => {
    expect(line('plan', 'plan', brantford(1), emptyState())).toBe('Captive plan edited (1 location: BRANTFORD, ON changed)');
    expect(line('plan', 'plan', null)).toBe('Captive plan reset to built-in');
    const two = brantford(1);
    two.plan = two.plan.filter((x) => x.k !== 'BIGGAR|SK');
    expect(line('plan', 'plan', two)).toBe('Captive plan edited (1 location: BIGGAR, SK removed)');   // against the edited plan before
  });

  it('puts a multi-unit deadhead on one line and caps the count', () => {
    const ops = [
      { coll: 'deadheads', key: 'CN1', value: { to: 'EDMONTON|AB', eta: '14:00', note: '' } },
      { coll: 'assignments', key: 'CN9', value: { k: '', note: '' } },
      { coll: 'deadheads', key: 'CN3', value: { to: 'EDMONTON|AB', eta: '14:00', note: '' } },
      { coll: 'deadheads', key: 'CN4', value: null },
      { coll: 'deadheads', key: 'CN5', value: null },
    ];
    expect(describeOps(ops, s, ctx)).toEqual(['Deadhead CN1, CN3 → EDMONTON, AB ETA 14:00', 'Released CN9', 'Cancelled deadheads CN4, CN5']);
    const many = Array.from({ length: 10 }, (_, i) => ({ coll: 'assignments', key: 'U' + i, value: { k: '', note: '' } }));
    expect(describeOps(many, s, ctx, 4)).toEqual(['Released U0', 'Released U1', 'Released U2', '…and 7 more changes']);
  });
});
