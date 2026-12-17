/**
 * Rebuild addition: "⬇ Offline copy" in the header saves the whole planner as one .html file that opens from
 * disk with no network (file:// skips the shared plan and the update check). Hosted, the file is the page as
 * served; from disk, it is the page as it was before the app drew anything (taken when this module loads).
 * The copy holds the app and the built-in sample, not this browser's plan: Shift Handoff (.json) carries that.
 */
import { triggerBlobDownload } from './modal.js';

const pristine = '<!DOCTYPE html>\n' + document.documentElement.outerHTML;

async function pageHtml() {
  if (/^https?:$/.test(location.protocol)) {
    try {
      const r = await fetch(location.href, { cache: 'no-store', credentials: 'same-origin' });
      const t = r.ok ? await r.text() : '';
      if (t.includes('id="appVersion"')) return t;
    } catch { /* offline: fall back to the copy taken at load */ }
  }
  return pristine;
}

export async function downloadOfflineCopy(btn) {
  const v = (document.getElementById('appVersion')?.textContent || '').trim() || 'v';
  if (btn) btn.disabled = true;
  try { triggerBlobDownload(`trail-only-planner-${v}-offline.html`, await pageHtml(), 'text/html;charset=utf-8'); }
  finally { if (btn) btn.disabled = false; }
}
