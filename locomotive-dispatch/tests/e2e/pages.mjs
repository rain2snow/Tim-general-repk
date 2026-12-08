/**
 * A stand-in for Cloudflare Pages for the hosted e2e scripts: serves dist/index.html and runs the
 * real Pages Functions (login middleware, api/snapshot, api/state, api/log, api/turnovers) over an in-memory KV.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { onRequest as middleware } from '../../functions/_middleware.js';
import { onRequest as snapshotApi } from '../../functions/api/snapshot.js';
import { onRequest as stateApi } from '../../functions/api/state.js';
import { onRequest as logApi } from '../../functions/api/log.js';
import { onRequest as turnoversApi } from '../../functions/api/turnovers.js';
import { memoryKv } from '../fixtures/memoryKv.js';

const ROUTES = { '/api/snapshot': snapshotApi, '/api/state': stateApi, '/api/log': logApi, '/api/turnovers': turnoversApi };

/** -> { origin, env (login + DISPATCH_KV), kv, close } */
export async function startPages(root) {
  const kv = memoryKv();
  const env = { AUTH_USER: 'dispatch', AUTH_PASS: 'test-only', DISPATCH_KV: kv };
  const html = readFileSync(path.join(root, 'dist/index.html'));
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const url = `http://${req.headers.host}${req.url}`;
    const request = new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    const fn = ROUTES[new URL(url).pathname];
    const next = async () => (fn ? fn({ request, env }) : new Response(html, { headers: { 'Content-Type': 'text/html' } }));
    const out = await middleware({ request, env, next });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${server.address().port}`, env, kv, close: () => server.close() };
}
