// Cloudflare Pages Function: the snapshot shared by everyone who opens the hosted console.
// Stored in the KV namespace bound as DISPATCH_KV, under one key, as { source, savedAt, meta, fleet }.
// The login middleware runs first, so only signed-in users reach it.
const KEY = 'snapshot';
const json = (body, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export async function onRequest({ request, env }) {
  const kv = env.DISPATCH_KV;
  if (!kv) return json('{"error":"DISPATCH_KV is not bound for this deployment."}', 503);
  if (request.method === 'GET') {
    const v = await kv.get(KEY);
    return v ? json(v) : json('null', 404);
  }
  if (request.method === 'PUT') {
    let snap;
    try { snap = await request.json(); } catch { return json('{"error":"Not JSON."}', 400); }
    if (!snap || !snap.meta || !snap.meta.snapshot || !Array.isArray(snap.fleet)) return json('{"error":"Not a snapshot."}', 400);
    await kv.put(KEY, JSON.stringify({ source: 'upload', savedAt: new Date().toISOString(), meta: snap.meta, fleet: snap.fleet }));
    return json('{"ok":true}');
  }
  if (request.method === 'DELETE') {
    await kv.delete(KEY);
    return json('{"ok":true}');
  }
  return json('{"error":"Method not allowed."}', 405);
}
