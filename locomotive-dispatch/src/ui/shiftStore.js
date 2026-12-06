/**
 * Per-browser shift settings (not part of the session handoff file):
 *   shift:  { by, start, draft } | null                           the dispatcher's open shift
 *   inbox:  { by, note, at, ack }                                  turnover received in an imported session
 *   desk:   { region, hub }                                        Priorities filter
 *   pane:   'prio' | 'queue'                                       right panel tab
 *   badges: true | false                                           attention badges on the map
 */
const KEY = {
  shift: 'cn-dispatch.shift.v1',
  inbox: 'cn-dispatch.turnover-in.v1',
  desk: 'cn-dispatch.desk.v1',
  pane: 'cn-dispatch.prio-pane.v1',
  badges: 'cn-dispatch.map-attention.v1',
  lastBy: 'cn-dispatch.last-by',
};

const read = (key, fallback, ok) => {
  try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return ok(v) ? v : fallback; } catch { return fallback; }
};
const write = (key, v) => { try { if (v == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage blocked */ } };
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

export const loadShift = () => read(KEY.shift, null, (v) => isObj(v) && typeof v.by === 'string' && typeof v.start === 'string');
export const saveShift = (s) => write(KEY.shift, s);
export const loadInbox = () => read(KEY.inbox, null, isObj);
export const saveInbox = (v) => write(KEY.inbox, v);
export const loadDesk = () => read(KEY.desk, { region: '', hub: '' }, isObj);
export const saveDesk = (v) => write(KEY.desk, v);
export const loadPane = () => read(KEY.pane, 'prio', (v) => v === 'prio' || v === 'queue');
export const savePane = (v) => write(KEY.pane, v);
export const loadBadges = () => read(KEY.badges, true, (v) => typeof v === 'boolean');
export const saveBadges = (v) => write(KEY.badges, v);
export const loadLastBy = () => read(KEY.lastBy, '', (v) => typeof v === 'string');
export const saveLastBy = (v) => write(KEY.lastBy, v);
