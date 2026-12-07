/**
 * Dispatcher state shared by everyone on the hosted console, and the changes (ops) between two
 * versions of it. Pure: the browser (ui/sharedState.js) and the Pages Function (functions/api/state.js)
 * apply ops with this same code.
 *
 *   state = { plan: editedPlan | null (= built-in), assignments: { loco: {k, note, at, from?} },
 *             deadheads: { loco: {to, eta, note, at} }, consists: { id: {...} }, swaps: { id: {...} },
 *             actionPlans: { key: value } }
 *   op    = { coll: 'plan'|'assignments'|'deadheads'|'consists'|'swaps'|'actionPlans', key, value }
 *           value null deletes the key; the plan is one op with key 'plan' (null = built-in plan).
 *
 * The app keeps consists and swaps as arrays; here every collection is a map keyed by id, so two
 * dispatchers changing different units never touch the same key.
 */
import { diffPlan } from './planEdit.js';
import { ACTION_KEY_RE } from './store.js';

export const MAP_COLLS = ['assignments', 'deadheads', 'consists', 'swaps', 'actionPlans'];
export const COLLS = ['plan', ...MAP_COLLS];

export const emptyState = () => ({ plan: null, assignments: {}, deadheads: {}, consists: {}, swaps: {}, actionPlans: {} });

const clone = (v) => JSON.parse(JSON.stringify(v));
const byId = (list) => Object.fromEntries((list || []).map((x) => [x.id, x]));
const idOrder = (a, b) => (+a.id.slice(1) - +b.id.slice(1)) || String(a.id).localeCompare(String(b.id));

/** The shared part of currentSession() (settings and the snapshot stay per browser), as plain JSON. */
export function toShared(session) {
  let plan = null;
  if (session.plan) { const { shops, ...rest } = session.plan; plan = rest; }   // shops are built in
  return clone({
    plan,
    assignments: session.assignments || {},
    deadheads: session.deadheads || {},
    consists: byId(session.consists),
    swaps: byId(session.swaps),
    actionPlans: session.actionPlans || {},
  });
}

/** Back to the app's shape: consists and swaps as arrays, in id order. */
export function fromShared(state) {
  const s = { ...emptyState(), ...(state || {}) };
  return {
    plan: s.plan,
    assignments: s.assignments,
    deadheads: s.deadheads,
    consists: Object.values(s.consists).sort(idOrder),
    swaps: Object.values(s.swaps).sort(idOrder),
    actionPlans: s.actionPlans,
  };
}

/** Deep equality for JSON values; key order and undefined-valued keys do not matter. */
export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a).filter((k) => a[k] !== undefined), kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
}

/** The ops that turn `prev` into `next`, one per changed key. */
export function diffState(prev, next) {
  const ops = [];
  if (!same(prev.plan ?? null, next.plan ?? null)) ops.push({ coll: 'plan', key: 'plan', value: next.plan ?? null });
  MAP_COLLS.forEach((coll) => {
    const a = prev[coll] || {}, b = next[coll] || {};
    Object.keys(b).forEach((key) => { if (!same(a[key], b[key])) ops.push({ coll, key, value: b[key] }); });
    Object.keys(a).forEach((key) => { if (!(key in b)) ops.push({ coll, key, value: null }); });
  });
  return ops;
}

/** Apply ops to a state (not mutated). Each op sets or deletes one key, so applying twice changes nothing. */
export function applyOps(state, ops) {
  const next = { ...emptyState(), ...(state || {}) };
  const copied = new Set();
  ops.forEach(({ coll, key, value }) => {
    if (coll === 'plan') { next.plan = value ?? null; return; }
    if (!copied.has(coll)) { next[coll] = { ...next[coll] }; copied.add(coll); }
    if (value == null) delete next[coll][key]; else next[coll][key] = value;
  });
  return next;
}

/* ------------------------------------------------------------------ validation (server boundary) */
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Why an op is malformed, or '' when it is fine. */
export function opError(op) {
  if (!isObj(op)) return 'An op must be an object.';
  const { coll, key, value } = op;
  if (!COLLS.includes(coll)) return `Unknown collection "${String(coll).slice(0, 40)}".`;
  if (typeof key !== 'string' || !key || key.length > 200) return `${coll}: bad key.`;
  if (value == null) return coll === 'plan' && key !== 'plan' ? 'plan: the key must be "plan".' : '';
  if (coll === 'plan') return key === 'plan' && isObj(value) && Array.isArray(value.plan) ? '' : 'plan: expected { plan: [...] }.';
  if (coll === 'actionPlans') return ACTION_KEY_RE.test(key) && typeof value === 'string' ? '' : `actionPlans: bad entry "${key.slice(0, 40)}".`;
  if (!isObj(value)) return `${coll}.${key}: expected an object.`;
  if ((coll === 'consists' || coll === 'swaps') && value.id !== key) return `${coll}.${key}: the id must match the key.`;
  return '';
}

/* ------------------------------------------------------------------ change log lines */
const clip = (s, n = 200) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const withNote = (note) => (note ? ` · ${clip(note)}` : '');
const eta = (e) => (e ? ` ETA ${e}` : '');

/** A readable name for an action-plan key ('short:EDMONTON|AB:done' -> 'shortage at Edmonton, AB'). */
export function actionLabel(key, { place = (k) => k, hubName = (id) => id } = {}) {
  const id = key.replace(/:done$/, '');
  const [kind, rest] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
  const [loco, k] = rest.split('@');
  if (kind === 'short') return `shortage at ${place(rest)}`;
  if (kind === 'dead') return `dead unit ${rest}`;
  if (kind === 'insp') return `inspection of ${loco} at ${place(k)}`;
  if (kind === 'retask') return `re-task of ${loco} at ${place(k)}`;
  const [from, to] = rest.split('>');
  return from === 'none' ? `hub ${hubName(to)} short` : `hub transfer ${hubName(from)} → ${hubName(to)}`;
}

function planLine(prev, next, builtinPlan, place) {
  if (!next) return 'Captive plan reset to built-in';
  const before = prev || builtinPlan;
  const d = before ? diffPlan(before, next) : [];
  if (!d.length) return 'Captive plan edited (train re-homing)';
  const names = d.slice(0, 5).map((x) => `${place(x.k)} ${x.kind}`);
  return `Captive plan edited (${d.length} location${d.length === 1 ? '' : 's'}: ${names.join('; ')}${d.length > 5 ? `; +${d.length - 5} more` : ''})`;
}

/**
 * One line for the change log. `prev` is the state before the op.
 * ctx: { place(k) -> 'Edmonton, AB', hubName(id), builtinPlan } (all optional).
 */
export function describeOp(op, prev, ctx = {}) {
  const place = ctx.place || ((k) => k);
  const { coll, key, value } = op;
  const was = coll === 'plan' ? prev.plan : (prev[coll] || {})[key];
  switch (coll) {
    case 'plan': return planLine(was, value, ctx.builtinPlan, place);
    case 'assignments':
      if (!value) return `Undid ${was && was.k === '' ? 'release' : 'assignment'} of ${key}`;
      return value.k === '' ? `Released ${key}${withNote(value.note)}` : `Assigned ${key} to ${place(value.k)}${withNote(value.note)}`;
    case 'deadheads':
      return value ? `Deadhead ${key} → ${place(value.to)}${eta(value.eta)}${withNote(value.note)}` : `Cancelled deadhead ${key}`;
    case 'consists':
      if (!value) return `Dissolved consist ${(was && was.name) || key}`;
      return `Consist ${value.name || key} at ${place(value.k)}: ${(value.units || []).join('+')}${value.job ? ` · job ${value.job}` : ''}${withNote(value.note)}`;
    case 'swaps':
      if (!value) return `Cancelled swap plan ${key}`;
      return `Swap plan ${key}: ${place(value.point)} ⇄ ${place(value.base)} · to shop ${(value.toHub || []).join(', ') || '—'} · back ${(value.toPoint || []).join(', ') || '—'}${eta(value.eta)}${withNote(value.note)}`;
    case 'actionPlans': {
      const what = actionLabel(key, ctx);
      if (key.endsWith(':done')) return value === '1' ? `Marked done: ${what}` : `Reopened: ${what}`;
      return value ? `Plan note on ${what}: ${clip(value)}` : `Cleared plan note on ${what}`;
    }
    default: return `${coll} ${key} changed`;
  }
}

/**
 * Lines for a set of ops: a deadhead of several units together (same destination, ETA and note) is
 * one line, as is a batch of cancelled deadheads. At most `max` lines.
 */
export function describeOps(ops, prev, ctx = {}, max = 200) {
  const lines = [], dh = new Map();
  ops.forEach((op) => {
    if (op.coll !== 'deadheads') { lines.push(describeOp(op, prev, ctx)); return; }
    const g = op.value ? [op.value.to, op.value.eta, op.value.note].join('|') : '×';
    if (dh.has(g)) { dh.get(g).locos.push(op.key); return; }
    const group = { op, locos: [op.key] };
    dh.set(g, group);
    lines.push(group);
  });
  const out = lines.map((x) => {
    if (typeof x === 'string') return x;
    const line = describeOp({ ...x.op, key: x.locos.join(', ') }, prev, ctx);
    return x.op.value ? line : line.replace('Cancelled deadhead ', x.locos.length > 1 ? 'Cancelled deadheads ' : 'Cancelled deadhead ');
  });
  return out.length > max ? [...out.slice(0, max - 1), `…and ${out.length - max + 1} more changes`] : out;
}
