// Cloudflare Pages Function: the accountability log written by api/state (one KV key per change,
// log:<ISO at>:<rev>:<id>). GET ?from=YYYY-MM-DD&to=YYYY-MM-DD (UTC days, default: the last 14 days)
// -> { from, to, entries: [{ id, at, by, unit, kind, text }] }, oldest first.
// Small changes live in the key's metadata, so a day costs one KV list; larger ones are read one by one.
const MAX_DAYS = 62, DEFAULT_DAYS = 14;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

export async function onRequest({ request, env }) {
  const kv = env.TRAIL_KV;
  if (!kv) return json({ error: 'TRAIL_KV is not bound for this deployment.' }, 503);
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
  const q = new URL(request.url).searchParams;
  const to = q.get('to') || new Date().toISOString().slice(0, 10);
  const from = q.get('from') || addDays(to, -(DEFAULT_DAYS - 1));
  if (!DAY.test(from) || !DAY.test(to) || isNaN(Date.parse(from)) || isNaN(Date.parse(to))) return json({ error: 'from / to must be YYYY-MM-DD.' }, 400);
  if (from > to || addDays(from, MAX_DAYS - 1) < to) return json({ error: `At most ${MAX_DAYS} days, from on or before to.` }, 400);

  const changes = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    let cursor;
    do {
      const page = await kv.list({ prefix: `log:${d}`, cursor });
      for (const k of page.keys) changes.push(k.metadata || (await kv.get(k.name, 'json')));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  }
  const entries = [];
  for (const c of changes.filter(Boolean).sort((a, b) => String(a.at).localeCompare(String(b.at)) || a.rev - b.rev)) {
    for (const e of c.entries || []) entries.push({ id: e.id, at: c.at, by: c.by, unit: e.unit || null, kind: e.kind, text: e.text });
  }
  return json({ from, to, entries });
}
