// Cloudflare Pages Function: the snapshot shared by everyone who opens the hosted console.
// Stored in the KV namespace bound as DISPATCH_KV, under one key, as { source, savedAt, meta, fleet }.
// The login middleware runs first, so only signed-in users reach it.
// The body is stored as sent, without parsing: parsing a 1 MB snapshot can use up the free plan's
// 10 ms of CPU per request.
const KEY = 'snapshot';
const MAX = 25 * 1024 * 1024;   // KV value limit
const json = (body, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function onRequest({ request, env }) {
  const kv = env.DISPATCH_KV;
  if (!kv) return json('{"error":"DISPATCH_KV is not bound for this deployment."}', 503);
  if (request.method === 'GET') {
    const v = await kv.get(KEY);
    return v ? json(v) : json('null', 404);
  }
  if (request.method === 'PUT') {
    const body = await request.text();
    if (body.length > MAX) return json('{"error":"Too large."}', 413);
    if (!body.startsWith('{"source":"upload"') || !body.includes('"meta":') || !body.includes('"fleet":[')) return json('{"error":"Not a snapshot."}', 400);
    await kv.put(KEY, body);
    return json('{"ok":true}');
  }
  if (request.method === 'DELETE') {
    await kv.delete(KEY);
    return json('{"ok":true}');
  }
  return json('{"error":"Method not allowed."}', 405);
}
