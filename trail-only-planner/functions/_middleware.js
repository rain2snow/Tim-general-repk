// Cloudflare Pages: HTTP Basic Auth in front of the whole site (the same login as the dispatch console).
// Credentials come from the AUTH_USER / AUTH_PASS variables set in the Pages project settings.
export async function onRequest({ request, env, next }) {
  if (!env.AUTH_USER || !env.AUTH_PASS) {
    return new Response('AUTH_USER and AUTH_PASS are not set for this deployment.', { status: 500 });
  }
  const expected = 'Basic ' + btoa(`${env.AUTH_USER}:${env.AUTH_PASS}`);
  if (request.headers.get('Authorization') === expected) return next();
  return new Response('Login required', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Trail-Only Shop Planner", charset="UTF-8"' },
  });
}
