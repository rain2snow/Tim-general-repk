/**
 * A snapshot that came from an STP upload or a session import is kept in this browser, so it
 * survives a reload (otherwise the console falls back to the built-in snapshot). Stored losslessly
 * as { meta, fleet } — fleet records carry the raw STP fields (rowsFromFleet rebuilds the export).
 */
const KEY = 'cn-dispatch.snapshot.v1';

export function loadSavedSnapshot() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    return v && v.meta && Array.isArray(v.fleet) ? v : null;
  } catch { return null; }
}

/** @returns true when saved (false e.g. when the browser's storage quota is exceeded) */
export function saveSnapshot(data, source) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ source, savedAt: new Date().toISOString(), meta: data.meta, fleet: data.fleet }));
    return true;
  } catch { return false; }
}

export function clearSavedSnapshot() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

/*
 * Shared snapshot: on the hosted console (Cloudflare Pages, functions/api/snapshot.js) an upload is
 * also saved on the server, so everyone who opens the console gets it. Opened from disk there is
 * no server and these do nothing.
 */
const API = 'api/snapshot';
/** Served over http(s), i.e. the hosted console (functions/ present); false when opened from disk. */
export const hosted = () => typeof location !== 'undefined' && /^https?:$/.test(location.protocol);

/** The shared snapshot, or null (none saved, no server, or no answer within `ms`). */
export async function fetchSharedSnapshot(ms = 5000) {
  if (!hosted()) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(API, { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) return null;
    const v = await res.json();
    return v && v.meta && Array.isArray(v.fleet) ? v : null;
  } catch { return null; } finally { clearTimeout(timer); }
}

/** @returns true when saved for everyone, null when not hosted, else why it failed (e.g. 'HTTP 503') */
export async function publishSnapshot(data) {
  if (!hosted()) return null;
  try {
    const body = JSON.stringify({ source: 'upload', savedAt: new Date().toISOString(), meta: data.meta, fleet: data.fleet });
    const res = await fetch(API, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body });
    return res.ok || `HTTP ${res.status}`;
  } catch (err) { return err.message || 'network error'; }
}

export async function unpublishSnapshot() {
  if (!hosted()) return null;
  try { return (await fetch(API, { method: 'DELETE' })).ok; } catch { return false; }
}
