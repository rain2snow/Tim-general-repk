// Cloudflare Pages: HTTP Basic Auth in front of the whole site (the same login as the dispatch console).
// Credentials come from the AUTH_USER / AUTH_PASS variables set in the Pages project settings.
// The page (and version.json) must never come from a browser or proxy cache: a cached copy kept showing
// an old build until the planner opened a private window. The page is one ~300 KB file, so always
// fetching it fresh is cheap. API responses already set their own Cache-Control.
function noStore(res) {
  if (res.headers.has('Cache-Control') && /no-store/.test(res.headers.get('Cache-Control'))) return res;
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-store, max-age=0');
  out.headers.delete('ETag');
  out.headers.delete('Last-Modified');
  return out;
}

export async function onRequest({ request, env, next }) {
  if (!env.AUTH_USER || !env.AUTH_PASS) {
    return new Response('AUTH_USER and AUTH_PASS are not set for this deployment.', { status: 500 });
  }
  const expected = 'Basic ' + btoa(`${env.AUTH_USER}:${env.AUTH_PASS}`);
  if (request.headers.get('Authorization') === expected) return noStore(await next());
  return new Response('Login required', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Trail-Only Shop Planner", charset="UTF-8"' },
  });
}
