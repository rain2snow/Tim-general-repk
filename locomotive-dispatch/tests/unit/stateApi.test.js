import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { onRequest as stateApi } from '../../functions/api/state.js';
import { onRequest as logApi } from '../../functions/api/log.js';
import { memoryKv } from '../fixtures/memoryKv.js';
import { loadData } from '../fixtures/snapshotRows.js';

let kv, env;
beforeEach(() => { kv = memoryKv(); env = { DISPATCH_KV: kv }; });

const call = (fn, method, path, body) => fn({
  env,
  request: new Request('https://dispatch.example' + path, { method, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) }),
});
const get = async (path = '/api/state') => { const r = await call(stateApi, 'GET', path); return { status: r.status, body: r.status === 204 ? null : await r.json() }; };
const patch = async (body) => { const r = await call(stateApi, 'PATCH', '/api/state', body); return { status: r.status, body: await r.json() }; };
const logs = async (q = '') => { const r = await call(logApi, 'GET', '/api/log' + q); return { status: r.status, body: await r.json() }; };

const assign = (loco, k) => ({ coll: 'assignments', key: loco, value: { k, note: '', at: '2026-12-07T10:00:00Z' } });

describe('api/state', () => {
  it('starts empty', async () => {
    expect(await get()).toEqual({ status: 200, body: { rev: 0, state: null } });
  });

  it('applies ops, bumps rev and returns the state', async () => {
    const a = await patch({ by: 'A', ops: [assign('CN1', 'EDMONTON|AB')], lines: ['Assigned CN1 to Edmonton, AB'] });
    expect(a.status).toBe(200);
    expect(a.body.rev).toBe(1);
    expect(a.body.state.assignments).toEqual({ CN1: { k: 'EDMONTON|AB', note: '', at: '2026-12-07T10:00:00Z' } });
    const b = await patch({ by: 'B', ops: [assign('CN2', ''), { coll: 'actionPlans', key: 'short:EDMONTON|AB', value: 'send 2' }], lines: ['x'] });
    expect(b.body.rev).toBe(2);
    expect(Object.keys(b.body.state.assignments)).toEqual(['CN1', 'CN2']);   // A's change kept
    const g = await get();
    expect(g.body).toMatchObject({ rev: 2, by: 'B', state: b.body.state });
  });

  it('deletes with value null, and a repeated PATCH leaves the same state', async () => {
    await patch({ by: 'A', ops: [assign('CN1', 'X'), assign('CN2', 'Y')] });
    const del = { by: 'A', ops: [{ coll: 'assignments', key: 'CN1', value: null }] };
    const once = await patch(del), twice = await patch(del);
    expect(twice.body.state).toEqual(once.body.state);
    expect(Object.keys(twice.body.state.assignments)).toEqual(['CN2']);
  });

  it('answers 204 to ?since when nothing changed', async () => {
    await patch({ by: 'A', ops: [assign('CN1', 'X')] });
    expect((await get('/api/state?since=1')).status).toBe(204);
    expect((await get('/api/state?since=0')).body.rev).toBe(1);
  });

  it('costs two KV writes per change: the state and one log entry', async () => {
    await patch({ by: 'A', ops: [assign('CN1', 'X')], lines: ['Assigned CN1'] });
    expect(kv.writes).toBe(2);
    expect([...kv.values.keys()].filter((k) => k.startsWith('log:'))).toHaveLength(1);
  });

  it('writes only the log for ops: []', async () => {
    const r = await patch({ by: 'A', ops: [], lines: ['Snapshot uploaded: 2026-12-01'] });
    expect(r.body).toEqual({ rev: 0, state: null });
    expect(kv.values.has('state')).toBe(false);
    expect(kv.writes).toBe(1);
  });

  it('refuses malformed input', async () => {
    expect((await patch({ by: 'A', ops: [{ coll: 'theme', key: 'x', value: 'dark' }] })).status).toBe(400);
    expect((await patch({ by: 'A', ops: [{ coll: 'plan', key: 'plan', value: { nope: 1 } }] })).status).toBe(400);
    expect((await patch({ by: 'A', ops: 'all' })).status).toBe(400);
    expect((await patch({ by: 'A', ops: [], lines: [1] })).status).toBe(400);
    expect((await patch('not json')).status).toBe(400);
    expect((await patch({ by: 'A', ops: [], lines: ['x'.repeat(600 * 1024)] })).status).toBe(413);
    expect((await call(stateApi, 'DELETE', '/api/state')).status).toBe(405);
    expect(kv.writes).toBe(0);
  });

  it('takes a whole captive plan', async () => {
    const plan = loadData('static-plan.json');
    const r = await patch({ by: 'A', ops: [{ coll: 'plan', key: 'plan', value: { plan: plan.plan, meta: plan.meta } }], lines: ['Captive plan edited'] });
    expect(r.status).toBe(200);
    expect(r.body.state.plan.plan).toHaveLength(plan.plan.length);
  });

  it('answers 503 without the KV binding', async () => {
    env = {};
    expect((await call(stateApi, 'GET', '/api/state')).status).toBe(503);
    expect((await call(logApi, 'GET', '/api/log')).status).toBe(503);
  });
});

describe('api/log', () => {
  // a clock that moves on a minute per change, from 2026-12-07 10:00 UTC
  let t;
  const tick = () => { vi.setSystemTime(new Date(Date.UTC(2026, 11, 7, 10, t++))); };
  beforeEach(() => { t = 0; vi.useFakeTimers({ toFake: ['Date'] }); tick(); });
  afterEach(() => { vi.useRealTimers(); });
  const today = '2026-12-07';

  it('lists the change log, oldest first, with who and rev', async () => {
    await patch({ by: 'Dispatcher A', ops: [assign('CN1', 'X')], lines: ['Assigned CN1 to X'] }); tick();
    await patch({ by: 'Dispatcher B', ops: [], lines: ['Snapshot uploaded'] }); tick();
    await patch({ by: 'Dispatcher B', ops: [assign('CN1', '')], lines: ['Released CN1'] }); tick();
    const r = await logs();
    expect(r.body.from).toBe('2026-12-06');   // default: yesterday and today
    expect(r.status).toBe(200);
    expect(r.body.to).toBe(today);
    expect(r.body.entries.map((e) => [e.by, e.rev, e.lines.join()])).toEqual([
      ['Dispatcher A', 1, 'Assigned CN1 to X'], ['Dispatcher B', 1, 'Snapshot uploaded'], ['Dispatcher B', 2, 'Released CN1'],
    ]);
    expect(r.body.entries.map((e) => e.at.slice(11, 16))).toEqual(['10:00', '10:01', '10:02']);
  });

  it('reads an entry too large for metadata from its value', async () => {
    const big = Array.from({ length: 30 }, (_, i) => `Assigned CN${i} to a terminal with a long name, somewhere far`);
    await patch({ by: 'A', ops: [], lines: big });
    const [k] = (await kv.list({ prefix: 'log:' })).keys;
    expect(k.metadata).toBeUndefined();
    expect((await logs()).body.entries[0].lines).toEqual(big);
  });

  it('pages through a busy day', async () => {
    kv = memoryKv({ pageSize: 2 }); env = { DISPATCH_KV: kv };
    for (let i = 0; i < 5; i++) { await patch({ by: 'A', ops: [], lines: ['change ' + i] }); tick(); }
    expect((await logs()).body.entries.map((e) => e.lines[0])).toEqual(['change 0', 'change 1', 'change 2', 'change 3', 'change 4']);
  });

  it('only returns the days asked for', async () => {
    await kv.put('log:2026-11-30T23:59:00.000Z:1:a', '{}', { metadata: { at: '2026-11-30T23:59:00.000Z', by: 'A', rev: 1, lines: ['old'] } });
    await kv.put('log:2026-12-01T00:01:00.000Z:2:b', '{}', { metadata: { at: '2026-12-01T00:01:00.000Z', by: 'A', rev: 2, lines: ['new'] } });
    expect((await logs('?from=2026-12-01&to=2026-12-01')).body.entries.map((e) => e.lines[0])).toEqual(['new']);
    expect((await logs('?from=2026-11-30&to=2026-12-01')).body.entries.map((e) => e.lines[0])).toEqual(['old', 'new']);
  });

  it('refuses bad ranges', async () => {
    expect((await logs('?from=yesterday')).status).toBe(400);
    expect((await logs('?from=2026-12-02&to=2026-12-01')).status).toBe(400);
    expect((await logs('?from=2026-01-01&to=2026-12-01')).status).toBe(400);
  });
});
