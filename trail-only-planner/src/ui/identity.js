/** The planner's name: asked once per browser, shown in the header, recorded with every change. */
import { loadName, saveName } from './persist.js';

let name = loadName();
let onSet = null;

export const plannerName = () => name;

function renderChip() {
  const el = document.getElementById('plannerName');
  if (el) el.textContent = name || 'not set';
}

export function openIdentity(required) {
  const m = document.getElementById('identityModal'), input = document.getElementById('identityInput');
  m.dataset.required = required ? '1' : '';
  document.getElementById('identityMsg').textContent = '';
  input.value = name;
  m.classList.add('open');
  setTimeout(() => input.focus(), 0);
}

function save() {
  const v = document.getElementById('identityInput').value.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!v) { document.getElementById('identityMsg').textContent = 'Enter your name to continue.'; return; }
  name = v;
  saveName(v);
  document.getElementById('identityModal').classList.remove('open');
  renderChip();
  if (onSet) onSet(v);
}

/** Wire the dialog; asks for a name straight away when this browser has none. `where` describes where changes are kept. */
export function initIdentity({ where, onChange } = {}) {
  onSet = onChange || null;
  const m = document.getElementById('identityModal');
  document.getElementById('identityWhere').textContent = where || '';
  document.getElementById('identitySaveBtn').addEventListener('click', save);
  document.getElementById('identityInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  m.addEventListener('click', (e) => { if (e.target === m && !m.dataset.required) m.classList.remove('open'); });
  document.getElementById('plannerChip').addEventListener('click', () => openIdentity(false));
  renderChip();
  if (!name) openIdentity(true);
}

export const identityOpen = () => document.getElementById('identityModal').classList.contains('open');
