/**
 * Hosted only: offer a reload when a newer build has been deployed while this page was open (or the
 * browser served an old copy). Reads version.json (a few bytes, a static file: no KV) when the tab comes
 * back into view, at most every 2 minutes, and once a minute after the page opens. Nothing changes on its
 * own: a banner shows the new version and a Reload button, which first saves unsent changes in this
 * browser (they survive the reload and still wait for ⇅ Sync).
 */
import { flushNow, allowLeave } from './sharedState.js';

const MIN_GAP_MS = 2 * 60 * 1000;
let lastAt = 0, shown = false;

const current = () => (document.getElementById('appVersion')?.textContent || '').trim();

export async function checkForUpdate() {
  lastAt = Date.now();
  try {
    const res = await fetch(`version.json?t=${lastAt}`, { cache: 'no-store' });
    if (!res.ok || !(res.headers.get('Content-Type') || '').includes('json')) return null;
    const { version } = await res.json();
    if (version && current() && version !== current()) showBanner(version);
    return version || null;
  } catch { return null; }
}

function showBanner(version) {
  if (shown) return;
  shown = true;
  const bar = document.createElement('div');
  bar.id = 'updateBanner';
  bar.className = 'update-banner';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span>A newer version (<strong></strong>) is available. Your unsynced changes are kept.</span><button type="button" class="btn btn-sm" id="updateReloadBtn">Reload</button>`;
  bar.querySelector('strong').textContent = version;
  bar.querySelector('button').addEventListener('click', async () => { await flushNow(); allowLeave(); location.reload(); });
  document.body.appendChild(bar);
}

export function startUpdateCheck() {
  if (!/^https?:$/.test(location.protocol)) return;
  setTimeout(checkForUpdate, 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastAt >= MIN_GAP_MS) checkForUpdate();
  });
}
