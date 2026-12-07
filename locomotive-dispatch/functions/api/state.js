// Cloudflare Pages Function: the dispatcher state shared by everyone on the hosted console
// (captive-plan edits, assignments, deadheads, consists, swap plans, action plans and done flags).
// KV binding DISPATCH_KV:
//   state                    { rev, savedAt, by, state }, metadata { rev }
//   log:<ISO at>:<rev>:<id>  { at, by, rev, lines }, one key per PATCH (also in metadata when it fits)
// GET            -> { rev, savedAt, by, state } or { rev: 0, state: null }; ?since=<rev> -> 204 when unchanged
// PATCH { by, ops, lines } applies ops (core/changes.js), bumps rev, logs the lines -> { rev, state }.
//   ops: [] with lines only writes the log.
// KV has no compare-and-swap: two PATCHes in the same instant can lose one op. Ops are per key, so the
// window is small. The login middleware runs first.
import { applyOps, emptyState, opError } from '../../src/core/changes.js';

const KEY = 'state';
const MAX_BODY = 512 * 1024;
const MAX_LINES = 500, MAX_LINE = 1000;
const META_MAX = 1024;   // KV metadata limit, bytes of JSON
const json = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body),
  { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

/** Why a PATCH body is malformed, or ''. */
function bodyError(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return 'Expected { by, ops, lines }.';
  if (!Array.isArray(msg.ops)) return '"ops" must be a list.';
  if (msg.lines != null && !(Array.isArray(msg.lines) && msg.lines.every((l) => typeof l === 'string'))) return '"lines" must be a list of text.';
  if ((msg.lines || []).length > MAX_LINES) return `At most ${MAX_LINES} log lines.`;
  if (msg.by != null && typeof msg.by !== 'string') return '"by" must be text.';
  for (const op of msg.ops) { const e = opError(op); if (e) return e; }
  return '';
}

export async function onRequest({ request, env }) {
  const kv = env.DISPATCH_KV;
  if (!kv) return json({ error: 'DISPATCH_KV is not bound for this deployment.' }, 503);

  if (request.method === 'GET') {
    const since = new URL(request.url).searchParams.get('since');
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
    const lines = (msg.lines || []).map((l) => l.slice(0, MAX_LINE));
    const at = new Date().toISOString();

    const cur = (await kv.get(KEY, 'json')) || { rev: 0, state: null };
    let out = { rev: cur.rev, state: cur.state };
    if (msg.ops.length) {
      out = { rev: cur.rev + 1, savedAt: at, by, state: applyOps(cur.state || emptyState(), msg.ops) };
      await kv.put(KEY, JSON.stringify(out), { metadata: { rev: out.rev } });
    }
    if (lines.length) {
      const entry = { at, by, rev: out.rev, lines };
      const body = JSON.stringify(entry);
      // a random suffix: two PATCHes in the same millisecond that read the same rev keep both entries
      const key = `log:${at}:${out.rev}:${Math.random().toString(36).slice(2, 8)}`;
      await kv.put(key, body, new TextEncoder().encode(body).length <= META_MAX ? { metadata: entry } : {});
    }
    return json({ rev: out.rev, state: out.state });
  }

  return json({ error: 'Method not allowed.' }, 405);
}
