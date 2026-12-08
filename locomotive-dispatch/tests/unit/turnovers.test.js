import { describe, it, expect, beforeEach } from 'vitest';
import { addTurnovers, parseTurnovers, turnoverError, turnoverFileName, KEEP_TURNOVERS } from '../../src/core/turnovers.js';
import { onRequest as turnoversApi } from '../../functions/api/turnovers.js';
import { memoryKv } from '../fixtures/memoryKv.js';

const t = (n, by = `D${n}`) => ({ by, start: `2026-12-0${n}T06:00:00.000Z`, end: `2026-12-0${n}T18:00:00.000Z`, text: `turnover ${n}\nline 2` });

describe('core/turnovers', () => {
  it('keeps the newest KEEP_TURNOVERS, newest first', () => {
    let list = [];
    for (let n = 1; n <= 7; n++) list = addTurnovers(list, t(n));
    expect(KEEP_TURNOVERS).toBe(5);
    expect(list.map((x) => x.by)).toEqual(['D7', 'D6', 'D5', 'D4', 'D3']);
  });

  it('adding the same turnover again changes nothing, an older one is dropped again', () => {
    const list = [7, 6, 5, 4, 3].map((n) => t(n));
    expect(addTurnovers(list, t(7))).toEqual(list);
    expect(addTurnovers(list, t(1))).toEqual(list);
  });

  it('rejects malformed turnovers', () => {
    expect(turnoverError(t(1))).toBe('');
    expect(turnoverError({ ...t(1), by: ' ' })).not.toBe('');
    expect(turnoverError({ ...t(1), end: 'soon' })).not.toBe('');
    expect(turnoverError({ ...t(1), text: 5 })).not.toBe('');
    expect(parseTurnovers([t(1), { by: 'x' }, null])).toEqual([t(1)]);
    expect(parseTurnovers('nope')).toEqual([]);
  });

  it('names the download after the end time and the dispatcher', () => {
    expect(turnoverFileName({ ...t(7), by: 'T. Chung / East' })).toBe('turnover_2026-12-07_1800_T.-Chung-East.txt');   // TZ=UTC in tests
  });
});

describe('api/turnovers', () => {
  let env;
  beforeEach(() => { env = { DISPATCH_KV: memoryKv() }; });
  const call = async (method, body) => {
    const r = await turnoversApi({ env, request: new Request('https://dispatch.example/api/turnovers', { method, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }) }) });
    return { status: r.status, body: await r.json() };
  };

  it('starts empty, keeps the last five, newest first', async () => {
    expect(await call('GET')).toEqual({ status: 200, body: [] });
    for (let n = 1; n <= 6; n++) expect((await call('POST', t(n))).status).toBe(200);
    const { body } = await call('GET');
    expect(body.map((x) => x.by)).toEqual(['D6', 'D5', 'D4', 'D3', 'D2']);
    expect(body[0].text).toBe('turnover 6\nline 2');
  });

  it('is idempotent and rejects bad bodies', async () => {
    await call('POST', t(1));
    expect((await call('POST', t(1))).body).toEqual([t(1)]);
    expect((await call('POST', { by: 'x' })).status).toBe(400);
    expect((await call('POST', 'not json')).status).toBe(400);
    expect((await call('DELETE')).status).toBe(405);
  });
});
