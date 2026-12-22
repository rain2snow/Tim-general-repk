// Cloudflare Pages Function: the shift plan shared by every planner on the hosted site (loaded report,
// shift date, winter priority, pit capacity, unit commitments / overrides / notes, audit baseline),
// and the accountability log of who changed what.
// KV binding TRAIL_KV:
//   state                    { rev, savedAt, by, state, log }, metadata { rev }; log = the newest RECENT_LOG_KEEP
//                            entries [{ id, at, by, unit, kind, text }], so the page-open read brings the Action Log too
//   log:<ISO at>:<rev>:<id>  { at, by, rev, entries: [{ id, unit, kind, text }] }, one key per PATCH
//                            (also in the key's metadata when it fits in 1 KB, so listing a day is cheap)
//   hist:<rev % 10>          the plan as saved by each of the last 10 syncs { rev, savedAt, by, state },
//                            metadata { rev, savedAt, by, ...historySummary } (one more write per sync)
// GET            -> { rev, savedAt, by, state, log } or { rev: 0, state: null }; ?since=<rev> -> 204 when unchanged
// GET ?history=1 -> { rev, states: [{ rev, savedAt, by, file, date, committed, notes, overrides }] }, newest
//                   first (one KV list; only when a planner opens ⟲ History)
// POST ?rollback=<rev> { by } -> makes that saved plan the shared plan again as a new rev, logs it -> { rev, state, log }
// PATCH { by, ops, entries } applies the ops (src/core/shared.js), bumps rev, logs the entries -> { rev, state, log }.
// KV has no compare-and-swap: two PATCHes at the same instant can lose one op. Ops are per key (one unit,
// one shop), so the window is small. The login middleware runs first.
import { applyOps, rebaseReportOps, emptyShared, opError, LOG_KINDS, HISTORY_KEEP, HISTORY_KEEP_OLD, RECENT_LOG_KEEP, historySummary } from '../../src/core/shared.js';

const KEY = 'state';
const MAX_BODY = 1024 * 1024;
const MAX_ENTRIES = 1000, MAX_TEXT = 500;
const META_MAX = 1024;
const KINDS = new Set(LOG_KINDS);
const json = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body),
  { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** Why a PATCH body is malformed, or ''. */
export function bodyError(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return 'Expected { by, ops, entries }.';
  if (!Array.isArray(msg.ops)) return '"ops" must be a list.';
  if (msg.by != null && typeof msg.by !== 'string') return '"by" must be text.';
  if (msg.entries != null && !Array.isArray(msg.entries)) return '"entries" must be a list.';
  if ((msg.entries || []).length > MAX_ENTRIES) return `At most ${MAX_ENTRIES} log entries.`;
  for (const e of msg.entries || []) {
    if (!e || typeof e !== 'object' || typeof e.text !== 'string' || !KINDS.has(e.kind)) return 'Each entry needs a known kind and text.';
    if (e.unit != null && typeof e.unit !== 'string') return 'An entry unit must be text.';
  }
  for (const op of msg.ops) { const e = opError(op); if (e) return e; }
  return '';
}

const histKey = (rev, keep = HISTORY_KEEP) => `hist:${rev % keep}`;
const withLog = (log, at, by, entries) => [...(log || []), ...entries.map((e) => ({ id: e.id, at, by, unit: e.unit || null, kind: e.kind, text: e.text }))].slice(-RECENT_LOG_KEEP);

/** Save the shared plan as written by a sync, in its history slot. */
async function putHistory(kv, out) {
  await kv.put(histKey(out.rev), JSON.stringify({ rev: out.rev, savedAt: out.savedAt, by: out.by, state: out.state }), { metadata: Object.assign({ rev: out.rev, savedAt: out.savedAt, by: out.by }, historySummary(out.state)) });
}

async function putLog(kv, at, by, rev, entries) {
  const entry = { at, by, rev, entries };
  const body = JSON.stringify(entry);
  // a random suffix: two PATCHes in the same millisecond that read the same rev keep both entries
  const key = `log:${at}:${rev}:${Math.random().toString(36).slice(2, 8)}`;
  await kv.put(key, body, new TextEncoder().encode(body).length <= META_MAX ? { metadata: entry } : {});
}

export async function onRequest({ request, env }) {
  const kv = env.TRAIL_KV;
  if (!kv) return json({ error: 'TRAIL_KV is not bound for this deployment.' }, 503);

  const url = new URL(request.url);
  if (request.method === 'GET' && url.searchParams.get('history')) {
    const [{ keys }, cur] = await Promise.all([kv.list({ prefix: 'hist:' }), kv.getWithMetadata(KEY)]);
    const states = keys.map((k) => k.metadata).filter((m) => m && typeof m.rev === 'number').sort((a, b) => b.rev - a.rev).slice(0, HISTORY_KEEP);
    return json({ rev: (cur.metadata && cur.metadata.rev) || 0, states });
  }

  if (request.method === 'POST' && url.searchParams.has('rollback')) {
    const want = Number(url.searchParams.get('rollback'));
    let msg = {};
    try { msg = JSON.parse((await request.text()) || '{}') || {}; } catch { return json({ error: 'Not JSON.' }, 400); }
    const valid = Number.isInteger(want) && want > 0;
    let h = valid ? await kv.get(histKey(want), 'json') : null;
    if (valid && (!h || h.rev !== want)) h = await kv.get(histKey(want, HISTORY_KEEP_OLD), 'json');
    if (!h || h.rev !== want) return json({ error: `Sync #${want} is no longer kept (only the last ${HISTORY_KEEP} are).` }, 404);
    const by = String(msg.by || '').trim().slice(0, 60) || 'unknown', at = new Date().toISOString();
    const cur = (await kv.get(KEY, 'json')) || { rev: 0 };
    const when = String(h.savedAt || '').replace('T', ' ').slice(0, 16);
    const entry = { id: Math.random().toString(36).slice(2, 12), unit: null, kind: 'ROLLBACK', text: `Rolled the shared plan back to sync #${want} (${h.by || 'unknown'}, ${when} UTC)` };
    const out = { rev: cur.rev + 1, savedAt: at, by, state: h.state || emptyShared(), log: withLog(cur.log, at, by, [entry]) };
    await kv.put(KEY, JSON.stringify(out), { metadata: { rev: out.rev } });
    await putHistory(kv, out);
    await putLog(kv, at, by, out.rev, [entry]);
    return json({ rev: out.rev, state: out.state, log: out.log });
  }

  if (request.method === 'GET') {
    const since = url.searchParams.get('since');
    const { value, metadata } = await kv.getWithMetadata(KEY);
    if (!value) return json({ rev: 0, state: null });
    if (since != null && metadata && metadata.rev <= Number(since)) return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
    return json(value);   // stored as sent: no parse needed
  }

  if (request.method === 'PATCH') {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: 'Too large.' }, 413);
    let msg;
    try { msg = JSON.parse(text); } catch { return json({ error: 'Not JSON.' }, 400); }
    const err = bodyError(msg);
    if (err) return json({ error: err }, 400);
    const by = String(msg.by || '').trim().slice(0, 60) || 'unknown';
    const at = new Date().toISOString();
    const entries = (msg.entries || []).map((e) => ({
      id: typeof e.id === 'string' ? e.id.slice(0, 40) : Math.random().toString(36).slice(2, 12),
      unit: e.unit ? String(e.unit).slice(0, 30) : null, kind: e.kind, text: e.text.slice(0, MAX_TEXT),
    }));

    const cur = (await kv.get(KEY, 'json')) || { rev: 0, state: null };
    let out = { rev: cur.rev, state: cur.state, log: cur.log || [] };
    if (msg.ops.length) {
      out = { rev: cur.rev + 1, savedAt: at, by, state: applyOps(cur.state || emptyShared(), rebaseReportOps(cur.state, msg.ops)), log: withLog(cur.log, at, by, entries) };
      await kv.put(KEY, JSON.stringify(out), { metadata: { rev: out.rev } });
      await putHistory(kv, out);
    }
    if (entries.length) await putLog(kv, at, by, out.rev, entries);
    return json({ rev: out.rev, state: out.state, log: out.log });
  }

  return json({ error: 'Method not allowed.' }, 405);
}
