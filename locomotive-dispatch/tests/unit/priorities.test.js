import { describe, it, expect } from 'vitest';
import { buildHubModel } from '../../src/core/hubs.js';
import { computeRetask, buildLocoIndex, stationIndex } from '../../src/core/planning.js';
import { buildPriorities, pickCoverUnits, planEditLines, shiftMoves, turnoverText, placeName, TURNOVER_LIST_MAX } from '../../src/core/priorities.js';
import { clonePlan } from '../../src/core/planEdit.js';
import { loadData, loadFixtureSnapshot } from '../fixtures/snapshotRows.js';

const data = loadFixtureSnapshot();
const locoIndex = buildLocoIndex(data.fleet);
const stationsByKey = stationIndex(data.stations);
const retask = computeRetask(data.stations, locoIndex);
const hubModel = buildHubModel(data, loadData('hubs.json'), { retask });
const memStore = (init = {}) => { const m = { ...init }; return { get: (k) => (k in m ? m[k] : null) }; };
const build = ({ store = memStore(), deadheads = {}, assignments = {} } = {}) =>
  buildPriorities(hubModel, { stationsByKey, locoIndex, retask, dead: data.dead, store, deadheads, assignments });
const items = build();
const byId = (id, list = items) => list.find((x) => x.id === id);

describe('priorities: one ranked list', () => {
  it('has one item per tactical action and per strategic transfer, ids unique', () => {
    const tactical = Object.values(hubModel.tactical).flat().length;
    expect(items).toHaveLength(tactical + hubModel.strategic.transfers.length);
    expect(new Set(items.map((x) => x.id)).size).toBe(items.length);
  });

  it('is ordered Act now, then Today, then Plan ahead', () => {
    const rank = { now: 0, today: 1, ahead: 2 };
    items.forEach((x, i) => { if (i) expect(rank[x.tier]).toBeGreaterThanOrEqual(rank[items[i - 1].tier]); });
  });

  it('gives every item a reason and a best fix', () => {
    items.forEach((x) => { expect(x.title).toBeTruthy(); expect(x.why).toBeTruthy(); expect(x.fix.text).toBeTruthy(); });
  });
});

describe('priorities: tiers', () => {
  it('a shortage the hub can cover with units in hand is Today, with named units to deadhead', () => {
    const x = byId('short:EDMONTON|AB');
    expect(x).toMatchObject({ tier: 'today', label: 'SHORT', title: 'EDMONTON, AB is short 4' });
    expect(x.fix.kind).toBe('cover');
    expect(x.fix.picks.map((p) => p.loco)).toEqual(['CN6012', 'CN5242', 'CN5267', 'CN9437']);
  });

  it('a shortage the hub cannot fully cover is Act now and says how many stay uncovered', () => {
    const x = byId('short:WATERLOO|IA');
    expect(x.tier).toBe('now');
    expect(x.fix.warn).toBe(true);
    expect(x.fix.text).toMatch(/1 still uncovered$/);
  });

  it('a shortage with no in-hub spare points to the hub transfer', () => {
    const x = byId('short:MANLY|IA');
    expect(x).toMatchObject({ tier: 'now' });
    expect(x.fix.kind).toBe('note');
    expect(x.fix.text).toMatch(/^No spare in hub\. .+ has surplus .+: plan a hub transfer\.$/);
  });

  it('a shared-pool member is Plan ahead and defers to the pool primary', () => {
    const x = byId('short:SENNETERR|PQ');
    expect(x).toMatchObject({ tier: 'ahead', label: 'SHARED POOL', title: 'SENNETERR, QC shares a pool with LAFERME, QC' });
  });

  it('inspections: overdue is Act now, due within 2 days Today, later Plan ahead', () => {
    const insp = items.filter((x) => x.kind === 'insp');
    insp.forEach((x) => {
      const s = stationsByKey[x.k], u = s.insp.find((i) => i.loco === x.loco);
      expect(x.tier).toBe(u.days < 0 ? 'now' : u.days <= 2 ? 'today' : 'ahead');
      expect(x.fix.kind).toBe('swap');
    });
    expect(insp.map((x) => x.tier)).toEqual(expect.arrayContaining(['now', 'today', 'ahead']));
  });

  it('a re-task is a Today quick win assigned in place', () => {
    const x = byId('retask:CN4130@BRAINTTER|ON');
    expect(x).toMatchObject({ tier: 'today', label: 'QUICK WIN', loco: 'CN4130', k: 'BRAINTTER|ON' });
    expect(x.fix.kind).toBe('assign');
  });

  it('hub transfers carry both hubs', () => {
    expect(byId('xfer:CHI>WAT')).toMatchObject({ kind: 'xfer', hub: 'WAT', hub2: 'CHI', title: 'Move 3 units Chicago → Waterloo' });
  });
});

describe('priorities: cover units', () => {
  const covers = items.filter((x) => x.fix.kind === 'cover');

  it('picks units at the suggested donor, of the needed family when the donor has it', () => {
    covers.forEach((x) => x.fix.picks.forEach((p) => {
      const donor = hubModel.coverPlan[x.k].from.find((d) => d.k === p.from);
      expect(donor).toBeTruthy();
      expect(locoIndex[p.loco].k).toBe(p.from);
      if (donor.fam) expect(locoIndex[p.loco].fam).toBe(donor.fam);
    }));
  });

  it('never proposes the same unit twice', () => {
    const all = covers.flatMap((x) => x.fix.picks.map((p) => p.loco));
    expect(new Set(all).size).toBe(all.length);
  });

  it('skips units already deadheaded or assigned', () => {
    const cover = hubModel.coverPlan['EDMONTON|AB'];
    const taken = new Set(['CN6012']);
    expect(pickCoverUnits(cover, stationsByKey, locoIndex, taken).map((p) => p.loco)).not.toContain('CN6012');
    const again = build({ deadheads: { CN6012: { to: 'X|AB', at: '' } } });
    expect(byId('short:EDMONTON|AB', again).fix.picks.map((p) => p.loco)).not.toContain('CN6012');
  });
});

describe('priorities: dispatcher plans', () => {
  it('reads planned / done state and the note from the action-plan store', () => {
    const list = build({ store: memStore({ 'short:EDMONTON|AB': 'on A461', 'retask:CN4130@BRAINTTER|ON': 'assigned', 'retask:CN4130@BRAINTTER|ON:done': '1' }) });
    expect(byId('short:EDMONTON|AB', list)).toMatchObject({ state: 'planned', note: 'on A461' });
    expect(byId('retask:CN4130@BRAINTTER|ON', list)).toMatchObject({ state: 'done' });
    expect(byId('short:WATERLOO|IA', list)).toMatchObject({ state: '', note: '' });
  });
});

describe('plan edit lines', () => {
  const builtin = loadData('static-plan.json');

  it('is empty for the built-in plan', () => {
    expect(planEditLines(builtin, builtin)).toEqual([]);
  });

  it('describes a requirement change, an added and a removed location', () => {
    const p = clonePlan(builtin);
    const s = p.plan.find((x) => x.k === 'HALIFAX|NS');
    s.required += 1;
    p.plan = p.plan.filter((x) => x.k !== 'BIGGAR|SK');
    p.plan.push({ ...s, k: 'NEWTOWN|NS', station: 'NEWTOWN' });
    const lines = planEditLines(builtin, p);
    expect(lines).toContainEqual({ k: 'HALIFAX|NS', text: `required ${s.required - 1} → ${s.required}` });
    expect(lines).toContainEqual({ k: 'NEWTOWN|NS', text: 'added to the plan' });
    expect(lines).toContainEqual({ k: 'BIGGAR|SK', text: 'removed from the plan' });
  });
});

describe('shift moves and turnover', () => {
  const place = (k) => placeName(stationsByKey, k);
  const state = {
    assignments: { CN1: { k: 'HALIFAX|NS', note: '', at: '2026-12-06T09:00:00Z' }, OLD: { k: 'HALIFAX|NS', at: '2026-12-05T09:00:00Z' } },
    deadheads: { CN2: { to: 'EDMONTON|AB', eta: '14:00', note: 'A461', at: '2026-12-06T08:00:00Z' }, CN3: { to: 'EDMONTON|AB', eta: '14:00', note: 'A461', at: '2026-12-06T08:00:00Z' } },
    swaps: [], consists: [],
  };

  it('lists moves since the shift started, oldest first, one line per deadhead group', () => {
    const moves = shiftMoves(state, '2026-12-06T00:00:00Z', place);
    expect(moves.map((m) => m.text)).toEqual(['Deadhead CN2, CN3 → EDMONTON, AB ETA 14:00 · A461', 'Assigned CN1 to HALIFAX, NS']);
  });

  it('writes every section, lists moves and caps the Act-now list', () => {
    const moves = shiftMoves(state, '2026-12-06T00:00:00Z', place);
    const txt = turnoverText({
      by: 'T. Chung', start: '2026-12-06T07:00:00Z', end: '2026-12-06T15:00:00Z', snapshot: '2026-09-23', desk: 'whole network',
      items, moves, system: hubModel.strategic.system, hubs: hubModel.hubs, planEdits: [], note: 'Call the shop\nre CN4789',
      hubName: (id) => hubModel.byId[id].name, place, fmt: (iso) => iso.slice(11, 16),
    });
    ['SHIFT TURNOVER', 'From: T. Chung   Shift: 07:00 → 15:00   STP snapshot: 2026-09-23', 'DONE / MOVES THIS SHIFT (2)', ' • 08:00  Deadhead CN2, CN3 → EDMONTON, AB ETA 14:00 · A461',
      'MARKED DONE (0)', 'IN PROGRESS (0)', 'CAPTIVE PLAN EDITS IN EFFECT (0)', ' • built-in plan', 'NOTE\nCall the shop\nre CN4789']
      .forEach((s) => expect(txt).toContain(s));
    const now = items.filter((x) => x.tier === 'now').length;
    expect(txt).toContain(`ACT NOW, NOT YET ADDRESSED (${now})`);
    expect(now).toBeGreaterThan(TURNOVER_LIST_MAX);
    expect(txt).toContain(`…and ${now - TURNOVER_LIST_MAX} more (see ★ Priorities)`);
  });
});
