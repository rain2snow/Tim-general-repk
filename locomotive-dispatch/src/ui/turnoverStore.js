/**
 * The last shift turnovers (core/turnovers.js). Always kept in this browser; on the hosted console also
 * on the server (functions/api/turnovers.js), so the next dispatcher sees them from any computer.
 * A turnover saved while the server was unreachable is sent the next time the list is loaded.
 */
import { addTurnovers, parseTurnovers } from '../core/turnovers.js';
import { hosted } from './snapshotStore.js';

const KEY = 'cn-dispatch.turnovers.v1', API = 'api/turnovers';

export function localTurnovers() {
  try { return parseTurnovers(JSON.parse(localStorage.getItem(KEY) || '[]')); } catch { return []; }
}
const saveLocal = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage blocked */ } };

async function post(t) {
  const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(t) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseTurnovers(await res.json());
}

/** The list, newest first: the server's merged with this browser's (which then match). */
export async function loadTurnovers() {
  const mine = localTurnovers();
  if (!hosted()) return mine;
  try {
    const res = await fetch(API, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const server = parseTurnovers(await res.json());
    const list = addTurnovers(server, ...mine);
    saveLocal(list);
    const unsent = list.filter((t) => !server.some((s) => s.by === t.by && s.end === t.end));
    unsent.forEach((t) => post(t).catch(() => { /* sent next time */ }));
    return list;
  } catch { return mine; }
}

/** Keep `t`; -> true when it is also saved on the server. */
export async function saveTurnover(t) {
  saveLocal(addTurnovers(localTurnovers(), t));
  if (!hosted()) return false;
  try { saveLocal(addTurnovers(await post(t), ...localTurnovers())); return true; } catch { return false; }
}
