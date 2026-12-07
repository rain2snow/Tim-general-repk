// Cloudflare Pages Function: the change log written by api/state (one KV key per change,
// log:<ISO at>:<rev>:<id>). GET ?from=YYYY-MM-DD&to=YYYY-MM-DD (UTC days, default: yesterday and today)
// -> { from, to, entries: [{ at, by, rev, lines }] }, oldest first.
// Small entries live in the key's metadata, so a day costs one KV list; larger ones are read one by one.
const MAX_DAYS = 31;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

export async function onRequest({ request, env }) {
  const kv = env.DISPATCH_KV;
  if (!kv) return json({ error: 'DISPATCH_KV is not bound for this deployment.' }, 503);
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
  const q = new URL(request.url).searchParams;
  const to = q.get('to') || new Date().toISOString().slice(0, 10);
  const from = q.get('from') || addDays(to, -1);
  if (!DAY.test(from) || !DAY.test(to) || isNaN(Date.parse(from)) || isNaN(Date.parse(to))) return json({ error: 'from / to must be YYYY-MM-DD.' }, 400);
  if (from > to || addDays(from, MAX_DAYS - 1) < to) return json({ error: `At most ${MAX_DAYS} days, from on or before to.` }, 400);

  const entries = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    let cursor;
    do {
      const page = await kv.list({ prefix: `log:${d}`, cursor });
      for (const k of page.keys) entries.push(k.metadata || (await kv.get(k.name, 'json')));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
  }
  return json({ from, to, entries: entries.filter(Boolean).sort((a, b) => String(a.at).localeCompare(String(b.at)) || a.rev - b.rev) });
}
