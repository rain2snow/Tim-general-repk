// Cloudflare Pages Function: the last shift turnovers, shared by everyone on the hosted console.
// KV binding DISPATCH_KV, key `turnovers`: [{ by, start, end, text }], newest first, the last 5 (core/turnovers.js).
// GET  -> the list ([] when none)
// POST { by, start, end, text } adds one (posting the same one again changes nothing) -> the list
// The login middleware runs first.
import { addTurnovers, parseTurnovers, turnoverError, MAX_TURNOVER_TEXT } from '../../src/core/turnovers.js';

const KEY = 'turnovers';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function onRequest({ request, env }) {
  const kv = env.DISPATCH_KV;
  if (!kv) return json({ error: 'DISPATCH_KV is not bound for this deployment.' }, 503);
  const stored = async () => parseTurnovers(await kv.get(KEY, 'json'));
  if (request.method === 'GET') return json(await stored());
  if (request.method === 'POST') {
    const body = await request.text();
    if (body.length > MAX_TURNOVER_TEXT + 1024) return json({ error: 'Too large.' }, 413);
    let t;
    try { t = JSON.parse(body); } catch { return json({ error: 'Not JSON.' }, 400); }
    const err = turnoverError(t);
    if (err) return json({ error: err }, 400);
    const list = addTurnovers(await stored(), t);
    await kv.put(KEY, JSON.stringify(list));
    return json(list);
  }
  return json({ error: 'Method not allowed.' }, 405);
}
