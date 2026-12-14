/**
 * A stand-in for Cloudflare Pages for the hosted e2e script: serves dist/index.html and runs the real
 * Pages Functions (login middleware, api/state, api/activity) over an in-memory KV.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { onRequest as middleware } from '../../functions/_middleware.js';
import { onRequest as stateApi } from '../../functions/api/state.js';
import { onRequest as activityApi } from '../../functions/api/activity.js';
import { memoryKv } from '../fixtures/memoryKv.js';

const ROUTES = { '/api/state': stateApi, '/api/activity': activityApi };
export const LOGIN = { username: 'planner', password: 'test-only' };

/** -> { origin, env (login + TRAIL_KV), kv, site ({ version } served as version.json; tests can change it), close } */
export async function startPages(root) {
  const kv = memoryKv();
  const env = { AUTH_USER: LOGIN.username, AUTH_PASS: LOGIN.password, TRAIL_KV: kv };
  const html = readFileSync(path.join(root, 'dist/index.html'));
  const site = { version: JSON.parse(readFileSync(path.join(root, 'dist/version.json'), 'utf8')).version };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const url = `http://${req.headers.host}${req.url}`;
    const request = new Request(url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
    const fn = ROUTES[new URL(url).pathname];
    const pathname = new URL(url).pathname;
    const next = async () => (fn ? fn({ request, env })
      : pathname === '/version.json' ? new Response(JSON.stringify({ version: site.version }), { headers: { 'Content-Type': 'application/json' } })
      : new Response(html, { headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=0, must-revalidate', ETag: '"x"' } }));
    const out = await middleware({ request, env, next });
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { origin: `http://127.0.0.1:${server.address().port}`, env, kv, site, close: () => server.close() };
}
