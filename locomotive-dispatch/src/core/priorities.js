/**
 * Priorities: every tactical action and strategic transfer as one ranked list, each with a plain
 * reason and the best fix the dispatcher can apply. Pure — the shift panel (ui/console/priorities.js)
 * renders it and the turnover text summarises it.
 *
 *   item = { id, kind, tier, label, hub, hub2?, k, loco?, title, why, sort, state: ''|'planned'|'done', note,
 *            fix: { kind: 'cover'|'assign'|'swap'|'note', text, warn?, picks?: [{ loco, model, from, km }] } }
 */
import { displayState } from './constants.js';
import { diffPlan } from './planEdit.js';
import { planState } from './store.js';
import { isGrouped } from './pools.js';

/** Act now: service at risk today. Today: fixable this shift. Plan ahead: coming due. */
export const TIERS = [
  { id: 'now', label: 'Act now', blurb: 'service at risk today' },
  { id: 'today', label: 'Today', blurb: 'fixable this shift' },
  { id: 'ahead', label: 'Plan ahead', blurb: 'coming due' },
];
const TIER_RANK = { now: 0, today: 1, ahead: 2 };
/** Inspections due within this many days are worked today; later ones are planned ahead. */
export const DUE_TODAY_DAYS = 2;

export const placeName = (stationsByKey, k) => {
  const s = stationsByKey[k];
  return s ? `${s.station}, ${displayState(s.state)}` : String(k || '').replace('|', ', ');
};
const plural = (n, w, many = w + 's') => `${n} ${n === 1 ? w : many}`;

/**
 * Real units for an in-hub cover suggestion: at each donor, its spares of the needed family first,
 * then its other available low/mid-HP units. Units already moved or assigned (`taken`) are skipped.
 */
export function pickCoverUnits(cover, stationsByKey, locoIndex, taken = new Set()) {
  const picks = [];
  const used = new Set(taken);
  for (const d of (cover && cover.from) || []) {
    const s = stationsByKey[d.k];
    if (!s) continue;
    const pool = [...(s.spare || []).map((u) => u.loco),
      ...(s.roster || []).filter((u) => u.desig === 'Available' && !u.road && !u.slug && !u.hhp && u.op !== 'LD').map((u) => u.loco)];
    let need = d.units;
    for (const loco of pool) {
      if (!need) break;
      if (used.has(loco)) continue;
      const f = locoIndex[loco];
      if (d.fam && f && f.fam && f.fam !== d.fam) continue;
      used.add(loco);
      picks.push({ loco, model: f ? f.model : '', from: d.k, km: d.km });
      need--;
    }
  }
  return picks;
}

function shortItem(a, ctx) {
  const { stationsByKey, hubName, transfersTo } = ctx;
  const s = stationsByKey[a.ref.id];
  const where = placeName(stationsByKey, s.k);
  if (isGrouped(s) && s.k !== s.grp_primary) {
    return {
      tier: 'ahead', label: 'SHARED POOL',
      title: `${where} shares a pool with ${placeName(stationsByKey, s.grp_primary)}`,
      why: `${s.have} on hand here · pool needs ${s.grp_required}, has ${s.grp_have}`,
      fix: { kind: 'note', text: `Cover the pool at ${placeName(stationsByKey, s.grp_primary)}; its card carries the shortage.` },
    };
  }
  const cover = a.cover || { from: [], uncovered: s.shortfall };
  const picks = pickCoverUnits(cover, stationsByKey, ctx.locoIndex, ctx.taken);
  picks.forEach((p) => ctx.taken.add(p.loco));
  const planned = cover.from.reduce((n, d) => n + d.units, 0);
  const uncovered = cover.uncovered + (planned - picks.length);
  const donors = cover.from.map((d) => `${d.units} ${d.fam ? d.fam + ' ' : ''}from ${placeName(stationsByKey, d.k)}${d.km != null ? ` (${d.km} km)` : ''}`).join(' + ');
  const xf = transfersTo(a.hub)[0];
  const noCover = xf && xf.from
    ? `No spare in hub. ${hubName(xf.from)} has surplus (${plural(xf.units, 'unit')}, ${xf.km} km): plan a hub transfer.`
    : 'No spare in hub or network: adjust the plan or find power outside the plan.';
  return {
    tier: s.have === 0 || uncovered > 0 ? 'now' : 'today', label: 'SHORT',
    title: `${where} is short ${s.shortfall}`,
    why: `Plan needs ${s.required}, ${s.have} on hand · ${plural(s.captive_jobs || 0, 'job')}`,
    fix: picks.length
      ? { kind: 'cover', picks, warn: uncovered > 0, text: `Deadhead ${donors}${uncovered > 0 ? ` · ${uncovered} still uncovered` : ''}` }
      : { kind: 'note', warn: true, text: noCover },
  };
}

function inspItem(a, ctx) {
  const s = ctx.stationsByKey[a.ref.id];
  const u = (s.insp || []).find((x) => x.loco === a.loco) || { days: 0, insp: '', model: a.model };
  const overdue = u.days < 0;
  return {
    tier: overdue ? 'now' : u.days <= DUE_TODAY_DAYS ? 'today' : 'ahead',
    label: overdue ? 'OVERDUE' : 'INSPECTION',
    title: `${a.loco} ${overdue ? `overdue ${-u.days}d` : `due in ${u.days}d`} for ${u.insp} inspection`,
    why: `${u.model} at ${placeName(ctx.stationsByKey, s.k)}${s.spare_n ? ` · ${plural(s.spare_n, 'spare')} on hand` : ' · no spare on hand to replace it'}`,
    fix: { kind: 'swap', warn: !s.spare_n, text: `Swap plan: send ${a.loco} to the shop terminal and bring a fit unit back. ${a.hint.replace(/^Swap into /, 'Shop: ')}` },
  };
}

function retaskItem(a, ctx) {
  const c = ctx.retask.find((x) => x.u.loco === a.loco && x.s.k === a.ref.id);
  const where = placeName(ctx.stationsByKey, a.ref.id);
  return {
    tier: 'today', label: 'QUICK WIN',
    title: `Re-task ${a.loco} to ${where}`,
    why: c ? `Sitting at ${where}, homed at ${c.home.station} (${c.home.status} +${c.slack})` : `Sitting at ${where}`,
    fix: { kind: 'assign', text: `Assign ${a.loco} to ${where}. It is already there, no movement needed.` },
  };
}

function deadItem(a, ctx) {
  const d = ctx.dead.find((x) => x.loco === a.loco) || {};
  return {
    k: d.lockey || null, tier: 'today', label: 'DEAD UNIT',
    title: `${a.loco} is dead at ${String(d.rawloc || '').trim()}: route to ${d.tname || 'a shop'}`,
    why: [d.model, d.notes, d.etr ? `ETR ${d.etr.split(' ')[0]}` : ''].filter(Boolean).join(' · '),
    fix: { kind: 'note', text: `${a.hint}. Log the train or move it is going on.` },
  };
}

const KINDS = { short: shortItem, insp: inspItem, retask: retaskItem, dead: deadItem };

function transferItem(t, { hubName }) {
  if (!t.from) {
    return {
      id: t.actid, kind: 'xfer', hub: t.to, k: null, tier: 'now', label: 'HUB SHORT', sort: -t.units,
      title: `${hubName(t.to)} needs ${plural(t.units, 'more unit')}: no hub has surplus`,
      why: 'Every hub is covering its own stations',
      fix: { kind: 'note', warn: true, text: 'Adjust the captive plan or source power outside the plan.' },
    };
  }
  return {
    id: t.actid, kind: 'xfer', hub: t.to, hub2: t.from, k: null, tier: 'today', label: 'HUB TRANSFER', sort: -t.units,
    title: `Move ${plural(t.units, 'unit')} ${hubName(t.from)} → ${hubName(t.to)}`,
    why: `${hubName(t.to)} is still short after covering its own stations · ${hubName(t.from)} has surplus · ${t.km} km`,
    fix: { kind: 'note', text: `Pick ${plural(t.units, 'spare unit')} at ${hubName(t.from)} and log the move.` },
  };
}

/**
 * Ranked priorities. `ctx`: { stationsByKey, locoIndex, retask, dead, store, deadheads, assignments }.
 * Units already deadheaded or assigned are never proposed again as cover.
 */
export function buildPriorities(hubModel, ctx) {
  if (!hubModel) return [];
  const transfers = hubModel.strategic.transfers || [];
  const hubName = (id) => (hubModel.byId[id] ? hubModel.byId[id].name : id);
  const c = {
    ...ctx, hubName,
    transfersTo: (id) => transfers.filter((t) => t.to === id),
    taken: new Set([...Object.keys(ctx.deadheads || {}), ...Object.keys(ctx.assignments || {})]),
  };
  const items = [];
  Object.values(hubModel.tactical).flat().forEach((a) => {
    const kind = a.actid.split(':')[0];
    const make = KINDS[kind];
    if (!make) return;
    items.push({ id: a.actid, kind, hub: a.hub, k: a.ref.kind === 'station' ? a.ref.id : null, loco: a.ref.kind === 'station' && kind === 'short' ? null : a.loco, sort: a.sort, ...make(a, c) });
  });
  transfers.forEach((t) => items.push(transferItem(t, c)));
  return items
    .map((x) => ({ ...x, state: planState(ctx.store, x.id), note: (ctx.store && ctx.store.get(x.id)) || '' }))
    .sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || a.sort - b.sort);
}

/** Captive-plan edits against the built-in plan, as short lines. */
export function planEditLines(builtin, plan) {
  if (!plan || plan === builtin) return [];
  return diffPlan(builtin, plan).map((d) => ({
    k: d.k,
    text: d.kind === 'added' ? 'added to the plan' : d.kind === 'removed' ? 'removed from the plan'
      : [d.required[0] !== d.required[1] ? `required ${d.required[0]} → ${d.required[1]}` : '',
        ...d.fields.filter((f) => f !== 'required').map((f) => `${f.replace(/_/g, ' ')} changed`)].filter(Boolean).join(', '),
  }));
}

/** Moves recorded since `since` (ISO), oldest first; a deadhead of several units together is one line. */
export function shiftMoves({ assignments = {}, deadheads = {}, swaps = [], consists = [] }, since, place) {
  const after = (at) => !since || (at && at >= since);
  const out = [];
  Object.entries(assignments).forEach(([loco, a]) => {
    if (after(a.at)) out.push({ at: a.at, text: a.k ? `Assigned ${loco} to ${place(a.k)}${a.note ? ` · ${a.note}` : ''}` : `Released ${loco}` });
  });
  const groups = new Map();
  Object.entries(deadheads).forEach(([loco, d]) => {
    if (!after(d.at)) return;
    const key = [d.at, d.to, d.eta, d.note].join('|');
    if (!groups.has(key)) groups.set(key, { ...d, locos: [] });
    groups.get(key).locos.push(loco);
  });
  groups.forEach((d) => out.push({ at: d.at, text: `Deadhead ${d.locos.join(', ')} → ${place(d.to)}${d.eta ? ` ETA ${d.eta}` : ''}${d.note ? ` · ${d.note}` : ''}` }));
  swaps.forEach((w) => {
    if (after(w.at)) out.push({ at: w.at, text: `Swap plan ${w.id}: ${place(w.point)} ⇄ ${place(w.base)} · to shop ${w.toHub.join(', ') || '—'} · back ${w.toPoint.join(', ') || '—'}${w.eta ? ` ETA ${w.eta}` : ''}` });
  });
  consists.forEach((c) => { if (after(c.at)) out.push({ at: c.at, text: `Consist ${c.name || c.id} at ${place(c.k)}: ${c.units.join('+')}` }); });
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** Most Act-now items listed by name in a turnover; the rest are counted. */
export const TURNOVER_LIST_MAX = 15;

/**
 * Plain-text shift turnover (goes into the session file's `note`, the clipboard, email or Teams).
 * `fmt` formats an ISO time; injected so the text is deterministic in tests.
 */
export function turnoverText({ by, start, end, snapshot, desk, items, moves, system = {}, hubs = [], planEdits = [], note = '', hubName, place, fmt }) {
  const open = items.filter((x) => x.state !== 'done');
  const count = (t) => open.filter((x) => x.tier === t).length;
  const shortHubs = hubs.filter((h) => h.residualShort > 0).map((h) => `${h.name} (−${h.residualShort})`);
  const planned = open.filter((x) => x.state === 'planned');
  const done = items.filter((x) => x.state === 'done');
  const crit = open.filter((x) => x.tier === 'now' && !x.state);
  const L = [
    'LOCOMOTIVE DISPATCH · SHIFT TURNOVER',
    `From: ${by || '—'}   Shift: ${start ? fmt(start) : '—'} → ${fmt(end)}   STP snapshot: ${snapshot || '—'}`,
    `Desk: ${desk}`,
    '',
    `NETWORK: ${count('now')} act now · ${count('today')} today · ${count('ahead')} plan ahead · required ${system.required ?? '—'}, on hand ${system.have ?? '—'}`,
    `Hubs still short after own cover: ${shortHubs.length ? shortHubs.join(', ') : 'none'}`,
    '', `DONE / MOVES THIS SHIFT (${moves.length})`,
    ...(moves.length ? moves.map((m) => ` • ${fmt(m.at)}  ${m.text}`) : [' • none']),
    '', `MARKED DONE (${done.length})`,
    ...(done.length ? done.map((x) => ` • ${x.title}${x.note ? ` · ${x.note}` : ''}`) : [' • none']),
    '', `IN PROGRESS (${planned.length})`,
    ...(planned.length ? planned.map((x) => ` • ${x.title} · ${x.note}`) : [' • none']),
    '', `ACT NOW, NOT YET ADDRESSED (${crit.length})`,
    ...(crit.length ? crit.slice(0, TURNOVER_LIST_MAX).map((x) => ` • ${x.title} (${hubName(x.hub)}) · fix: ${x.fix.text}`) : [' • none']),
    ...(crit.length > TURNOVER_LIST_MAX ? [` • …and ${crit.length - TURNOVER_LIST_MAX} more (see ★ Priorities)`] : []),
    '', `CAPTIVE PLAN EDITS IN EFFECT (${planEdits.length})`,
    ...(planEdits.length ? planEdits.slice(0, 20).map((e) => ` • ${place(e.k)}: ${e.text}`) : [' • built-in plan']),
  ];
  if (note && note.trim()) L.push('', 'NOTE', note.trim());
  return L.join('\n');
}
