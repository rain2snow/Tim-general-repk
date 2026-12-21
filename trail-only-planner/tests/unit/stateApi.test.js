// The Pages Functions over an in-memory KV: login, shared state revisions, the accountability log.
import { describe, it, expect } from 'vitest';
import { onRequest as login } from '../../functions/_middleware.js';
import { onRequest as stateApi } from '../../functions/api/state.js';
import { onRequest as activityApi } from '../../functions/api/activity.js';
import { memoryKv } from '../fixtures/memoryKv.js';
import { RECENT_LOG_KEEP } from '../../src/core/shared.js';

const env = () => ({ TRAIL_KV: memoryKv() });
const call = (fn, e, method = 'GET', body, url = 'http://x/api/state') => fn({ env: e, request: new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) }) });
const commit = (unit, by = 'Ann') => ({ by, ops: [{ coll: 'overrides', key: unit, value: { confirmedAddressed: true } }], entries: [{ id: 'e-' + unit, unit, kind: 'COMMIT', text: `Committed to address ${unit}` }] });

describe('login middleware', () => {
  const next = async () => new Response('app');
  it('refuses to serve without credentials configured', async () => expect((await login({ env: {}, request: new Request('http://x/'), next })).status).toBe(500));
  it('asks for a login', async () => {
    const res = await login({ env: { AUTH_USER: 'u', AUTH_PASS: 'p' }, request: new Request('http://x/'), next });
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toMatch(/Trail-Only/);
  });
  it('lets the right login through', async () => {
    const res = await login({ env: { AUTH_USER: 'u', AUTH_PASS: 'p' }, request: new Request('http://x/', { headers: { Authorization: 'Basic ' + btoa('u:p') } }), next });
    expect(await res.text()).toBe('app');
  });
});

describe('api/state', () => {
  it('answers 503 without the KV binding', async () => expect((await call(stateApi, {})).status).toBe(503));
  it('starts empty, then keeps revisions', async () => {
    const e = env();
    expect(await (await call(stateApi, e)).json()).toEqual({ rev: 0, state: null });
    const r1 = await (await call(stateApi, e, 'PATCH', commit('CN1'))).json();
    expect(r1.rev).toBe(1);
    expect(r1.state.overrides).toEqual({ CN1: { confirmedAddressed: true } });
    const r2 = await (await call(stateApi, e, 'PATCH', commit('CN2', 'Bo'))).json();
    expect(Object.keys(r2.state.overrides)).toEqual(['CN1', 'CN2']);
    const got = await (await call(stateApi, e)).json();
    expect(got).toMatchObject({ rev: 2, by: 'Bo' });
    expect((await call(stateApi, e, 'GET', undefined, 'http://x/api/state?since=2')).status).toBe(204);
    expect((await call(stateApi, e, 'GET', undefined, 'http://x/api/state?since=1')).status).toBe(200);
  });
  it('rejects malformed changes', async () => {
    const e = env();
    expect((await call(stateApi, e, 'PATCH', { ops: [{ coll: 'shops', key: 'FAKE', value: {} }] })).status).toBe(400);
    expect((await call(stateApi, e, 'PATCH', { ops: [], entries: [{ kind: 'HACK', text: 'x' }] })).status).toBe(400);
    // shop calls, the lock and the next-day check log their own kinds: a sync with them must go through
    for (const kind of ['CALL', 'CALL_UNDO', 'LOCK', 'CHECK', 'CHECK_CLOSED', 'CHECK_AT_SHOP', 'CHECK_IN_TRANSIT', 'CHECK_MISSED']) {
      expect((await call(stateApi, env(), 'PATCH', { by: 'Ann', ops: [], entries: [{ unit: null, kind, text: 'x' }] })).status).toBe(200);
    }
    expect((await call(stateApi, e, 'PATCH', 'not json')).status).toBe(400);
    expect((await call(stateApi, e, 'DELETE')).status).toBe(405);
    expect(e.TRAIL_KV.writes).toBe(0);
  });
  it('a log-only change does not bump the revision', async () => {
    const e = env();
    const r = await (await call(stateApi, e, 'PATCH', { by: 'Ann', ops: [], entries: [{ unit: null, kind: 'SETTING', text: 'x' }] })).json();
    expect(r.rev).toBe(0);
    expect(e.TRAIL_KV.writes).toBe(1);
  });
});

describe('api/state sync history and rollback', () => {
  it('keeps the plan of each of the last 10 syncs, one extra write per sync', async () => {
    const e = env();
    const w0 = e.TRAIL_KV.writes;
    await call(stateApi, e, 'PATCH', { by: 'Ann', ops: [{ coll: 'overrides', key: 'CN1', value: { confirmedAddressed: true } }], entries: [] });
    expect(e.TRAIL_KV.writes - w0).toBe(2);   // the plan and its history slot
    for (let i = 2; i <= 12; i++) await call(stateApi, e, 'PATCH', commit('CN' + i, i % 2 ? 'Ann' : 'Bo'));
    const h = await (await call(stateApi, e, 'GET', undefined, 'http://x/api/state?history=1')).json();
    expect(h.rev).toBe(12);
    expect(h.states.map((x) => x.rev)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    expect(h.states[0]).toMatchObject({ by: 'Bo', committed: 12, overrides: 12 });
  });
  it('rolls back to a kept sync as a new revision, logged, and can be undone', async () => {
    const e = env();
    for (let i = 1; i <= 3; i++) await call(stateApi, e, 'PATCH', commit('CN' + i));
    const r = await (await call(stateApi, e, 'POST', { by: 'Tim' }, 'http://x/api/state?rollback=1')).json();
    expect(r.rev).toBe(4);
    expect(Object.keys(r.state.overrides)).toEqual(['CN1']);
    const got = await (await call(stateApi, e)).json();
    expect(got).toMatchObject({ rev: 4, by: 'Tim' });
    const log = await (await call(activityApi, e, 'GET', undefined, 'http://x/api/activity')).json();
    expect(log.entries.at(-1)).toMatchObject({ by: 'Tim', kind: 'ROLLBACK' });
    expect(log.entries.at(-1).text).toMatch(/back to sync #1/);
    const undo = await (await call(stateApi, e, 'POST', { by: 'Tim' }, 'http://x/api/state?rollback=3')).json();
    expect(Object.keys(undo.state.overrides)).toEqual(['CN1', 'CN2', 'CN3']);
  });
  it('refuses a sync that is no longer kept', async () => {
    const e = env();
    for (let i = 1; i <= 11; i++) await call(stateApi, e, 'PATCH', commit('CN' + i));
    expect((await call(stateApi, e, 'POST', { by: 'Tim' }, 'http://x/api/state?rollback=1')).status).toBe(404);
    expect((await call(stateApi, e, 'POST', { by: 'Tim' }, 'http://x/api/state?rollback=junk')).status).toBe(404);
  });
});

describe('api/state recent log', () => {
  it('carries the newest log entries with the plan, so the page-open read brings the Action Log', async () => {
    const e = env();
    await call(stateApi, e, 'PATCH', commit('CN1', 'Ann'));
    const r = await (await call(stateApi, e, 'PATCH', commit('CN2', 'Bo'))).json();
    expect(r.log.map((x) => [x.by, x.unit, x.kind, x.id])).toEqual([['Ann', 'CN1', 'COMMIT', 'e-CN1'], ['Bo', 'CN2', 'COMMIT', 'e-CN2']]);
    const got = await (await call(stateApi, e)).json();
    expect(got.log).toEqual(r.log);
    expect(got.log[0].at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(JSON.parse(e.TRAIL_KV.values.get('hist:2')).log).toBeUndefined();   // history keeps the plan only
  });
  it('keeps only the newest entries', async () => {
    const e = env();
    for (let i = 1; i <= RECENT_LOG_KEEP + 3; i++) await call(stateApi, e, 'PATCH', commit('CN' + i));
    const got = await (await call(stateApi, e)).json();
    expect(got.log.length).toBe(RECENT_LOG_KEEP);
    expect(got.log.at(-1).unit).toBe('CN' + (RECENT_LOG_KEEP + 3));
  });
  it('adds a rollback to the recent log', async () => {
    const e = env();
    for (let i = 1; i <= 2; i++) await call(stateApi, e, 'PATCH', commit('CN' + i));
    const r = await (await call(stateApi, e, 'POST', { by: 'Tim' }, 'http://x/api/state?rollback=1')).json();
    expect(r.log.at(-1)).toMatchObject({ by: 'Tim', kind: 'ROLLBACK' });
  });
});

describe('api/state history saved by the old 5-slot ring', () => {
  it('still lists and restores those syncs until newer ones overwrite their slots', async () => {
    const e = env();
    for (let i = 1; i <= 5; i++) await call(stateApi, e, 'PATCH', commit('CN' + i));
    const kv = e.TRAIL_KV;
    const saved = await Promise.all([...kv.values.keys()].filter((k) => k.startsWith('hist:')).map(async (k) => [k, await kv.getWithMetadata(k)]));
    for (const [k] of saved) await kv.delete(k);
    for (const [, { value, metadata }] of saved) await kv.put(`hist:${metadata.rev % 5}`, value, { metadata });
    await call(stateApi, e, 'PATCH', commit('CN6'));
    const h = await (await call(stateApi, e, 'GET', undefined, 'http://x/api/state?history=1')).json();
    expect(h.states.map((x) => x.rev)).toEqual([6, 5, 4, 3, 2, 1]);
    const r = await (await call(stateApi, e, 'POST', { by: 'Tim' }, 'http://x/api/state?rollback=5')).json();
    expect(Object.keys(r.state.overrides)).toEqual(['CN1', 'CN2', 'CN3', 'CN4', 'CN5']);
  });
});

describe('api/activity', () => {
  it('lists who changed what, oldest first, stamped by the server', async () => {
    const e = env();
    await call(stateApi, e, 'PATCH', commit('CN1', 'Ann'));
    await call(stateApi, e, 'PATCH', commit('CN2', 'Bo'));
    const body = await (await call(activityApi, e, 'GET', undefined, 'http://x/api/activity')).json();
    expect(body.entries.map((x) => [x.by, x.unit, x.kind, x.id])).toEqual([['Ann', 'CN1', 'COMMIT', 'e-CN1'], ['Bo', 'CN2', 'COMMIT', 'e-CN2']]);
    expect(body.entries[0].at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
  it('checks the date range', async () => {
    expect((await call(activityApi, env(), 'GET', undefined, 'http://x/api/activity?from=2026-01-01&to=2026-12-31')).status).toBe(400);
    expect((await call(activityApi, env(), 'GET', undefined, 'http://x/api/activity?from=junk')).status).toBe(400);
  });
});
