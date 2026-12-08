/**
 * Shift gate and turnover.
 *  - Gate: until a dispatcher starts a shift under their name, a full-screen page covers the app, so
 *    every change is made, logged and shared under a name. It lists the last saved turnovers.
 *  - Header chip "Name · Hand over ▸": the handover writes a plain-text turnover (core/priorities.js
 *    turnoverText), downloads it as a .txt file and saves it (ui/turnoverStore.js: the last 5, shared on
 *    the hosted console). The next dispatcher sees the newest at the top of ★ Priorities.
 *  - A session file imported with a turnover in its note (⇅ Data & handoff) shows it there too.
 * Its moves are the change-log entries since the shift started: every dispatcher's on the hosted
 * console, this browser's otherwise.
 */
import { turnoverText } from '../core/priorities.js';
import { addTurnovers, turnoverFileName, KEEP_TURNOVERS } from '../core/turnovers.js';
import { esc } from '../core/html.js';
import { byId, downloadText } from './dom.js';
import { app, on, emit } from './state.js';
import { currentPriorities, currentPlanEdits, place, hubName, deskLabel, setPane } from './console/priorities.js';
import { loadShift, saveShift, loadInbox, saveInbox, saveLastBy } from './shiftStore.js';
import { localTurnovers, loadTurnovers, saveTurnover } from './turnoverStore.js';
import { localChangeLog, loadChangeLog, flushChanges, savedWhere } from './sharedState.js';

let shift = null, chip = null, gate = null;
let moves = [];        // the open handover's moves: { at, text }
let turnovers = [];    // saved turnovers, newest first

const fmt = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const download = (t) => downloadText(t.text.replace(/\r?\n/g, '\r\n'), turnoverFileName(t), 'text/plain;charset=utf-8');

export function initShift() {
  shift = loadShift();
  turnovers = localTurnovers();
  chip = document.createElement('button');
  chip.type = 'button';
  chip.id = 'shiftchip';
  chip.addEventListener('click', () => (shift ? openHandover() : showGate()));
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
  showGate();
  refreshTurnovers();
}

/** Bring in the server's turnovers (hosted), then redraw what shows them. */
function refreshTurnovers() {
  return loadTurnovers().then((list) => {
    turnovers = list;
    if (gate) renderGateList();
    emit('turnover');
  });
}

/** Change-log entries as turnover moves, oldest first; another dispatcher's carry their name. */
const asMoves = (entries) => entries.flatMap((e) => e.lines.map((text) => ({ at: e.at, text: e.by && e.by !== shift.by ? `${text} (${e.by})` : text })));

function renderChip() {
  if (!chip) return;
  const n = shift ? localChangeLog({ since: shift.start }).reduce((a, e) => a + e.lines.length, 0) : 0;
  chip.className = shift ? 'live' : '';
  chip.innerHTML = shift ? `<span class="dot"></span><span class="who">${esc(shift.by)}</span><span>Hand over ▸</span>` : 'Start<br>shift ▸';
  chip.title = shift ? `${shift.by}, on shift since ${fmt(shift.start)} · ${plural(n, 'change')} so far in this browser. Prepare the turnover for the next dispatcher.`
    : 'Start your shift';
}

/** At the top of ★ Priorities: an imported turnover, else the newest saved one until it is read this shift. */
function renderInbox(el) {
  if (!el) return;
  const ib = loadInbox(), last = turnovers[0];
  const show = ib && !ib.ack ? { by: ib.by, at: ib.at, text: ib.note }
    : shift && last && !shift.readTurnover && last.end < shift.start ? { by: last.by, at: last.end, text: last.text } : null;
  if (!show) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="px-inbox"><h4>Turnover from ${esc(show.by || 'the previous shift')}${show.at ? ` · ${esc(fmt(show.at))}` : ''}</h4>
    <pre>${esc(show.text || '(no note)')}</pre>
    <button type="button" class="px-btn pri" data-ack>Got it</button></div>`;
  el.querySelector('[data-ack]').addEventListener('click', () => {
    if (ib && !ib.ack) saveInbox({ ...ib, ack: true });
    else { shift.readTurnover = true; saveShift(shift); }
    emit('turnover');
  });
}

/* ---------------------------------------------------------------- gate */

function renderGateList() {
  gate.querySelector('#shift-gate-list').innerHTML = `<h4>Recent turnovers${turnovers.length ? ` · last ${turnovers.length}` : ''}</h4>`
    + (turnovers.length ? turnovers.map((t, i) => `<details${i ? '' : ' open'}><summary><b>${esc(t.by)}</b><span>${esc(fmt(t.start))} → ${esc(fmt(t.end))}</span>
        <button type="button" class="px-btn" data-dl="${i}">Download .txt</button></summary><pre>${esc(t.text)}</pre></details>`).join('')
      : '<p class="px-muted">No turnovers saved yet.</p>');
}

function showGate() {
  if (shift || gate) return;
  gate = document.createElement('div');
  gate.id = 'shift-gate';
  gate.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-labelledby="shift-gate-h">
    <h2 id="shift-gate-h">Locomotive Dispatch</h2>
    <p class="px-muted">Start your shift to open the console. Everything you assign, deadhead, swap, edit or note is recorded under your name and ${savedWhere()}.</p>
    <form><input type="text" id="shift-by" placeholder="Your name" maxlength="60" autocomplete="off" required>
      <button type="submit" class="px-btn pri" id="shift-start">Start shift ▸</button></form>
    <div id="shift-gate-list"></div></div>`;
  renderGateList();
  const input = gate.querySelector('#shift-by');
  gate.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const by = input.value.trim();
    if (!by) { input.focus(); return; }
    shift = { by, start: new Date().toISOString() };
    saveShift(shift); saveLastBy(by);
    gate.remove(); gate = null;
    renderChip(); emit('turnover');
  });
  gate.addEventListener('click', (e) => {
    const b = e.target.closest('[data-dl]');
    if (b) { e.preventDefault(); download(turnovers[+b.dataset.dl]); }
  });
  document.body.appendChild(gate);
  setTimeout(() => input.focus(), 30);
}

/* ---------------------------------------------------------------- handover */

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
      <p class="px-muted">“Export turnover” downloads this text as a .txt file and saves it in the app${savedWhere() === 'shared with everyone' ? ' for everyone' : ''}: the next dispatcher sees it when they start their shift. The last ${KEEP_TURNOVERS} turnovers are kept.</p>
    </div>
    <footer><button type="button" class="px-btn ghost" id="shift-end">End shift without handover</button>
      <button type="button" class="px-btn" id="shift-copy">Copy text</button>
      <button type="button" class="px-btn pri" id="shift-export">Export turnover (.txt) &amp; end shift</button></footer>`);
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
  const end = () => { shift = null; saveShift(null); d.close(); renderChip(); showGate(); emit('turnover'); };
  d.el.querySelector('#shift-export').addEventListener('click', () => {
    const t = { by: shift.by, start: shift.start, end: new Date().toISOString(), text: currentTurnover(note.value) };
    download(t);
    turnovers = addTurnovers(turnovers, t);
    end();
    saveTurnover(t).then(refreshTurnovers);
  });
  d.el.querySelector('#shift-end').addEventListener('click', () => { if (confirm('End your shift without saving a turnover?')) end(); });
}
