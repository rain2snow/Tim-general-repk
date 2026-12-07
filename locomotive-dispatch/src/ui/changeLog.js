/**
 * Fleet tab: the Change log panel. Who changed what, when, newest first, with a day and a
 * dispatcher filter and a CSV export. Hosted: every dispatcher's changes (api/log); opened from
 * disk: the changes made in this browser.
 */
import { esc, escAttr } from '../core/html.js';
import { csvCellMinimal } from '../core/csv.js';
import { downloadText } from './dom.js';
import { hosted } from './snapshotStore.js';
import { loadChangeLog } from './sharedState.js';

const SHOWN = 300;
const filter = { day: '', who: '' };   // day: '' = yesterday and today (local), else YYYY-MM-DD
let rows = [], seq = 0;

const fmt = (iso) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** [since, until) for the day filter, as ISO times. */
function range() {
  const now = new Date();
  if (!filter.day) return { since: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toISOString() };
  const [y, m, d] = filter.day.split('-').map(Number);
  return { since: new Date(y, m - 1, d).toISOString(), until: new Date(y, m - 1, d + 1).toISOString() };
}

export function changeLogHtml() {
  return '<div class="asg-panel" id="changelog"><div class="fl-head"><h3>Change log</h3>' +
    `<span class="fl-sub">${hosted() ? 'every dispatcher’s changes, as saved for everyone' : 'changes made in this browser'}</span>` +
    `<span class="asg-actions"><input type="date" class="cl-day" value="${escAttr(filter.day)}" max="${localDay(new Date())}" title="Day (empty: yesterday and today)">` +
    '<select class="cl-who" title="Dispatcher"><option value="">Everyone</option></select>' +
    '<button class="actexport" data-cl="export">Export CSV</button></span></div>' +
    '<div class="cl-body"><div class="cl-msg">Loading…</div></div></div>';
}

const visible = () => rows.filter((r) => !filter.who || r.by === filter.who);

function draw(panel, note = '') {
  const list = visible();
  const who = [...new Set(rows.map((r) => r.by))].sort();
  if (filter.who && !who.includes(filter.who)) who.unshift(filter.who);
  panel.querySelector('.cl-who').innerHTML = '<option value="">Everyone</option>' +
    who.map((w) => `<option value="${escAttr(w)}"${w === filter.who ? ' selected' : ''}>${esc(w)}</option>`).join('');
  panel.querySelector('.cl-body').innerHTML = (note ? `<div class="cl-msg warn">${esc(note)}</div>` : '') +
    (list.length ? '<table class="asg-tbl cl-tbl"><thead><tr><th>Time</th><th>Who</th><th>Change</th></tr></thead><tbody>' +
      list.slice(0, SHOWN).map((r) => `<tr><td class="dim">${esc(fmt(r.at))}</td><td>${esc(r.by)}</td><td>${esc(r.text)}</td></tr>`).join('') +
      '</tbody></table>' + (list.length > SHOWN ? `<div class="cl-msg">Showing the newest ${SHOWN} of ${list.length}; Export CSV has them all.</div>` : '')
      : `<div class="cl-msg">No changes ${filter.day ? 'on this day' : 'yesterday or today'}${filter.who ? ` by ${esc(filter.who)}` : ''}.</div>`);
}

async function load(panel) {
  const mine = ++seq;
  const { entries, error } = await loadChangeLog(range());
  if (mine !== seq || !panel.isConnected) return;   // the Fleet tab was rebuilt meanwhile
  rows = entries.flatMap((e) => e.lines.map((text) => ({ at: e.at, by: e.by || 'unknown', text }))).reverse();
  draw(panel, error ? `Could not load everyone's changes (${error}); showing this browser's.` : '');
}

export function wireChangeLog(box) {
  const panel = box.querySelector('#changelog');
  if (!panel) return;
  panel.querySelector('.cl-day').addEventListener('change', (e) => { filter.day = e.target.value; load(panel); });
  panel.querySelector('.cl-who').addEventListener('change', (e) => { filter.who = e.target.value; draw(panel); });
  panel.querySelector('[data-cl="export"]').addEventListener('click', () => {
    const csv = ['Time,Who,Change'].concat(visible().map((r) => [r.at, r.by, r.text].map(csvCellMinimal).join(','))).join('\n');
    downloadText(csv, `change_log_${filter.day || localDay(new Date())}.csv`);
  });
  load(panel);
}
