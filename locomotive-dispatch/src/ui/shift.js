/**
 * Shift turnover: "Start shift" / "Hand over" header chip. The handover writes a plain-text turnover
 * (core/priorities.js turnoverText) into the session file's `note` and exports it; importing that file
 * shows the turnover at the top of ★ Priorities until the next dispatcher acknowledges it.
 * Its moves are the change-log entries since the shift started: every dispatcher's on the hosted
 * console, this browser's otherwise.
 */
import { turnoverText } from '../core/priorities.js';
import { esc, escAttr } from '../core/html.js';
import { byId } from './dom.js';
import { app, on, emit } from './state.js';
import { exportSession } from './session.js';
import { currentPriorities, currentPlanEdits, place, hubName, deskLabel, setPane } from './console/priorities.js';
import { loadShift, saveShift, loadInbox, saveInbox, loadLastBy, saveLastBy } from './shiftStore.js';
import { localChangeLog, loadChangeLog, flushChanges } from './sharedState.js';

let shift = null, chip = null;
let moves = [];   // the open handover's moves: { at, text }

const fmt = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function initShift() {
  shift = loadShift();
  chip = document.createElement('button');
  chip.type = 'button';
  chip.id = 'shiftchip';
  chip.addEventListener('click', () => (shift ? openHandover() : openStart()));
  const anchor = byId('reloadbtn');
  anchor.parentNode.insertBefore(chip, anchor);
  on('assign', renderChip); on('plans', renderChip); on('data', renderChip);
  on('priorities', renderInbox);
  on('import', (b) => {
    if (!b.by && !b.note) return;
    saveInbox({ by: b.by || '', note: b.note || '', at: b.exportedAt || '', ack: false });
    setPane('prio');
    emit('turnover');
  });
  renderChip();
}

/** Change-log entries as turnover moves, oldest first; another dispatcher's carry their name. */
const asMoves = (entries) => entries.flatMap((e) => e.lines.map((text) => ({ at: e.at, text: e.by && e.by !== shift.by ? `${text} (${e.by})` : text })));

function renderChip() {
  if (!chip) return;
  const n = shift ? localChangeLog({ since: shift.start }).reduce((a, e) => a + e.lines.length, 0) : 0;
  chip.className = shift ? 'live' : '';
  chip.innerHTML = shift ? `<span class="dot"></span><span class="who">${esc(shift.by)}</span><span>Hand over ▸</span>` : 'Start<br>shift ▸';
  chip.title = shift ? `${shift.by}, on shift since ${fmt(shift.start)} · ${plural(n, 'change')} so far in this browser. Prepare the turnover for the next dispatcher.`
    : 'Start your shift: what you change is collected into a turnover for the next dispatcher';
}

function renderInbox(el) {
  const ib = loadInbox();
  if (!el || !ib || ib.ack) return;
  el.innerHTML = `<div class="px-inbox"><h4>Turnover from ${esc(ib.by || 'the previous shift')}${ib.at ? ` · ${esc(fmt(ib.at))}` : ''}</h4>
    <pre>${esc(ib.note || '(no note)')}</pre>
    <button type="button" class="px-btn pri" data-ack>Got it, start my shift</button></div>`;
  el.querySelector('[data-ack]').addEventListener('click', () => {
    saveInbox({ ...ib, ack: true });
    el.innerHTML = '';
    if (!shift) openStart();
  });
}

/* ---------------------------------------------------------------- dialogs */

function modal(html) {
  const m = document.createElement('div');
  m.className = 'px-modal';
  m.innerHTML = `<div class="px-dlg" role="dialog" aria-modal="true">${html}</div>`;
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close() { document.removeEventListener('keydown', onKey); m.remove(); }
  m.addEventListener('click', (e) => { if (e.target === m || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(m);
  return { el: m, close };
}

function openStart() {
  const ib = loadInbox();
  const d = modal(`<header><h3>Start shift</h3><button type="button" class="px-btn ghost" data-close aria-label="Close">✕</button></header>
    <div class="body"><label class="px-muted" for="shift-by">Your name</label>
      <input type="text" id="shift-by" value="${escAttr(loadLastBy())}" placeholder="e.g. T. Chung" maxlength="60">
      <p class="px-muted">Everything you assign, deadhead, swap or note from now on goes into your turnover for the next dispatcher.${ib && !ib.ack ? ` A turnover from ${esc(ib.by || 'the previous shift')} is waiting in ★ Priorities.` : ''}</p></div>
    <footer><button type="button" class="px-btn ghost" data-close>Cancel</button><button type="button" class="px-btn pri" id="shift-start">Start shift</button></footer>`);
  const input = d.el.querySelector('#shift-by');
  const go = () => {
    const by = input.value.trim();
    if (!by) { input.focus(); return; }
    shift = { by, start: new Date().toISOString() };
    saveShift(shift); saveLastBy(by);
    d.close(); renderChip();
  };
  d.el.querySelector('#shift-start').addEventListener('click', go);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  setTimeout(() => input.focus(), 30);
}

/** The turnover for the open shift, with `note` from the dispatcher. */
export function currentTurnover(note = '') {
  return turnoverText({
    by: shift && shift.by, start: shift && shift.start, end: new Date().toISOString(),
    snapshot: app.data.meta && app.data.meta.snapshot, desk: deskLabel(),
    items: currentPriorities(), moves,
    system: app.hubModel ? app.hubModel.strategic.system : {}, hubs: app.hubModel ? app.hubModel.hubs : [],
    planEdits: currentPlanEdits(), note, hubName, place, fmt,
  });
}

function openHandover() {
  const d = modal(`<header><h3>Hand over shift</h3><button type="button" class="px-btn ghost" data-close aria-label="Close">✕</button></header>
    <div class="body">
      <label class="px-muted" for="shift-note">Note for the next dispatcher</label>
      <textarea id="shift-note" rows="3" placeholder="Anything they must know: calls pending, crews, weather, units to watch…">${esc(shift.draft || '')}</textarea>
      <pre id="shift-preview"></pre>
      <p class="px-muted">“Export handoff file” saves the usual session file (assignments, deadheads, consists, swap plans, plan edits, action plans and the snapshot) with this turnover inside. When the next dispatcher imports it (⇅ Data &amp; handoff), the turnover opens at the top of ★ Priorities.</p>
    </div>
    <footer><button type="button" class="px-btn ghost" id="shift-end">End shift without handover</button>
      <button type="button" class="px-btn" id="shift-copy">Copy text</button>
      <button type="button" class="px-btn pri" id="shift-export">Export handoff file &amp; end shift</button></footer>`);
  const note = d.el.querySelector('#shift-note'), pre = d.el.querySelector('#shift-preview');
  const update = () => { pre.textContent = currentTurnover(note.value); shift.draft = note.value; saveShift(shift); };
  note.addEventListener('input', update);
  const since = shift.start;
  flushChanges();                                   // log the last few seconds' changes first
  moves = asMoves(localChangeLog({ since }));
  update();
  loadChangeLog({ since }).then((r) => { if (shift && shift.start === since && d.el.isConnected) { moves = asMoves(r.entries); update(); } });
  d.el.querySelector('#shift-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(currentTurnover(note.value)); d.el.querySelector('#shift-copy').textContent = 'Copied ✓'; }
    catch { const r = document.createRange(); r.selectNodeContents(pre); const s = getSelection(); s.removeAllRanges(); s.addRange(r); d.el.querySelector('#shift-copy').textContent = 'Selected: press Ctrl+C'; }
  });
  const end = () => { shift = null; saveShift(null); d.close(); renderChip(); };
  d.el.querySelector('#shift-export').addEventListener('click', () => { exportSession({ by: shift.by, note: currentTurnover(note.value) }); end(); });
  d.el.querySelector('#shift-end').addEventListener('click', () => { if (confirm('End your shift without exporting a handoff file?')) end(); });
}
