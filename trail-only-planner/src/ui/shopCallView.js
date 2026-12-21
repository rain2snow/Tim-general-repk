/**
 * Shop Calls (rebuild addition, tab 0): the orchestrator's call with motive power and each shop, one shop
 * at a time. Each call lists what is at the shop, what is inbound by train and the line point units nearby
 * that a shop truck could reach; units are committed here (or in the Inspector). Once the shops are
 * covered, "Lock in & send" freezes the commitments and gives one summary email; the next day's report is
 * checked against that locked list (Accountability → Next-day check).
 */
import { appState } from './state.js';
import { DAY_SHORT_LABELS } from '../core/constants.js';
import { escapeHtml, actionBadgeClass, humanActionLabel, humanCategoryLabel, formatStationDisplay, formatArrivalBadge, shortTierLabel } from '../core/format.js';
import { callKeys, callShops, callLabel, callRegion, buildCall, lockDrift, buildCommitmentEmailHtml, lockMailboxes, lockSummary } from '../core/shopCalls.js';
import { committedBadge } from './accountabilityView.js';

const SEND = 'SEND';
const callCtx = () => ({ units: appState.plannedUnits, shopConfigs: appState.shopConfigs, winterPriorityActive: appState.winterPriorityActive });
export const callsToday = () => appState.shopCalls[appState.anchorDate] || { date: appState.anchorDate, shops: {} };

function row(u, kind) {
  const ic = Boolean(u.override && u.override.confirmedAddressed);
  const where = u.train
    ? `<div class="call-now">Now: <strong>${escapeHtml(formatStationDisplay(u.canonPresent))}</strong> <span class="muted">(${u.hoursAtPresent}h)</span></div><div style="font-size:12px;"><span class="mono">${escapeHtml(u.train)}</span> → ${escapeHtml(formatStationDisplay(u.canonDest))}</div>`
    : `<div class="call-now">Now: <strong>${escapeHtml(formatStationDisplay(u.canonPresent))}</strong> <span class="muted">(${u.hoursAtPresent}h)</span></div><div class="muted" style="font-size:11.5px;">No train</div>`;
  const km = kind === 'vicinity' ? `<div class="muted" style="font-size:11.5px;">${u.callKm !== null && u.callKm !== undefined ? `~${u.callKm} km to ${escapeHtml(u.targetShop)}` : escapeHtml(u.targetShop)}${u.shopBasis ? (u.shopBasis.method === 'PROVINCE' ? ' · ≈ province' : ' · ≈ nearest') : ''}</div>` : '';
  const truck = kind === 'vicinity' ? (u.shopTruckEligible ? '<span class="badge badge-green">Shop truck OK</span>' : '<span class="badge">Needs the shop</span>') : '';
  const slot = u.slotRank !== null && u.slotRank !== undefined ? `<div class="muted" style="font-size:11px;">${u.slotAllocated ? 'Slot' : 'Rank'} #${u.slotRank} · ${escapeHtml(DAY_SHORT_LABELS[u.dayBucket] || '')}</div>` : '';
  const flags = [u.isFraOverdue ? '<span class="badge badge-red">FRA overdue</span>' : '', u.isNonFraOverdue ? '<span class="badge badge-amber">Insp. overdue</span>' : '', u.isLvvrDefect ? '<span class="badge">LVVR</span>' : '', truck].filter(Boolean).join(' ');
  const note = u.override && u.override.plannerNote ? `<div style="font-size:11.5px;margin-top:3px;color:var(--blue-ink);font-weight:600;">Note: ${escapeHtml(u.override.plannerNote)}</div>` : '';
  return `<tr data-unit-id="${escapeHtml(u.id)}" class="${ic ? 'call-committed' : ''}"><td class="mono"><strong>${escapeHtml(u.id)}</strong> <span class="badge call-status ${['LD', 'DM', 'DIT'].includes(u.status) ? 'badge-red' : (['DH', 'LH', 'SS'].includes(u.status) ? 'badge-amber' : '')}" title="Status">${escapeHtml(u.status || '—')}</span><div class="muted">${escapeHtml(u.locoType)} · ${escapeHtml(u.targetShop || '')}</div></td>`
    + `<td>${where}${km}</td><td>${kind === 'inbound' || kind === 'vicinity' ? formatArrivalBadge(u) : `<span class="badge">${escapeHtml(shortTierLabel(u.tier))}</span>`}</td>`
    + `<td><span class="badge ${actionBadgeClass(u.action)}">${escapeHtml(humanActionLabel(u.action))}</span>${slot}</td>`
    + `<td style="font-size:12px;">${escapeHtml(humanCategoryLabel(u.repairCategory))}<div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:3px;">${flags}</div></td>`
    + `<td class="num">${u.trailOnlyHours.toLocaleString()}h</td>`
    + `<td class="defect-cell"><div>${escapeHtml(u.notification)}</div>${note}${ic ? `<div style="margin-top:3px;">${committedBadge(u)}</div>` : ''}</td>`
    + `<td><button type="button" class="inline-act-btn ${ic ? 'active-toggle' : ''}" data-call-commit="${escapeHtml(u.id)}">${ic ? '✓ Committed (Undo)' : '✓ Commit'}</button></td></tr>`;
}

function section(title, sub, units, kind, empty) {
  const n = units.filter((u) => u.override && u.override.confirmedAddressed).length;
  const head = `<tr><th>Unit · Status</th><th>Current location</th><th>${kind === 'inbound' || kind === 'vicinity' ? 'Arrival' : 'Situation'}</th><th>Plan</th><th>Work</th><th class="num">Trail-only</th><th>Defect / notes</th><th></th></tr>`;
  return `<div class="call-section"><div class="call-section-head"><strong>${title} (${units.length})</strong><span class="muted">${sub}</span>${n ? `<span class="badge badge-green">${n} committed</span>` : ''}</div>`
    + (units.length ? `<div class="table-wrap"><table class="data-table call-table"><thead>${head}</thead><tbody>${units.map((u) => row(u, kind)).join('')}</tbody></table></div>` : `<div class="muted call-empty">${empty}</div>`) + '</div>';
}

function stepper(keys, rec, cur) {
  const covered = keys.filter((k) => rec.shops[k]).length;
  const chips = keys.map((k, i) => {
    const c = buildCall(k, callCtx()), done = Boolean(rec.shops[k]), reg = callRegion(k);
    const head = reg && (i === 0 || callRegion(keys[i - 1]) !== reg) ? `<span class="call-region">${escapeHtml(reg.label)}</span>` : '';
    return `${head}<button type="button" class="call-step ${k === cur ? 'active' : ''} ${done ? 'done' : ''}" data-call-key="${k}" title="${escapeHtml(callLabel(k, appState.shopConfigs))}">${done ? '✓ ' : ''}${escapeHtml(k)}<span class="call-step-n">${c.committed}/${c.total}</span></button>`;
  }).join('');
  const lock = rec.lock;
  return `<div class="call-export"><span class="muted">Before the call, send every shop its breakdown:</span><button type="button" class="btn btn-sm" id="bdCopyBtn">Copy all shops (rich HTML)</button><button type="button" class="btn btn-sm" id="bdHtmlBtn">Download all shops (.html)</button><button type="button" class="btn btn-sm" id="bdCsvBtn">Download all shops (.csv)</button><button type="button" class="btn btn-sm" id="bdToBtn">Copy "To:" (all shops)</button></div><div class="call-stepper"><span class="call-progress"><strong>${covered} of ${keys.length}</strong> shops covered</span>${chips}<button type="button" class="call-step send ${cur === SEND ? 'active' : ''} ${lock ? 'done' : ''}" data-call-key="${SEND}">${lock ? '✓ Locked' : '🔒 Lock in &amp; send'}</button></div>`;
}

function renderShop(key, rec, keys) {
  const c = buildCall(key, callCtx()), shops = callShops(key), done = rec.shops[key];
  const caps = shops.map((s) => { const st = appState.shopStats[s] || { usedService: 0, netService: 0, usedHeavy: 0, netHeavy: 0 }; return `${shops.length > 1 ? escapeHtml(s) + ': ' : ''}Service pit <strong>${st.usedService}/${st.netService}</strong> · Heavy bay <strong>${st.usedHeavy}/${st.netHeavy}</strong> · LVVR ${appState.shopConfigs[s].lvvrCertified ? 'yes' : 'no'}`; }).join('<br>');
  const mb = shops.map((s) => appState.shopConfigs[s].lrcMailbox).join('; ');
  const i = keys.indexOf(key), next = keys[i + 1] || SEND, prev = keys[i - 1];
  return `<div class="call-head"><div><div class="call-title">${escapeHtml(callLabel(key, appState.shopConfigs))}</div><div class="muted">To: ${escapeHtml(mb)}</div><div class="call-caps">${caps}</div></div>`
    + `<div class="call-actions">${done ? `<span class="badge badge-green">Call done · ${escapeHtml(done.by)}</span> <button type="button" class="btn btn-sm" data-call-undo="${key}">Reopen</button>` : ''}`
    + `${prev ? `<button type="button" class="btn btn-sm" data-call-key="${prev}">◂ ${escapeHtml(prev)}</button>` : ''}`
    + `<button type="button" class="btn btn-sm btn-primary" id="callDoneBtn" data-call-done="${key}" data-call-next="${next}">${done ? 'Next' : 'Mark call done'} ▸ ${next === SEND ? 'Lock in &amp; send' : escapeHtml(next)}</button></div></div>`
    + section('At the shop now', 'In the shop yard or its metro yard: work them now or hold them', c.atShop, 'atShop', 'Nothing for this shop is sitting in its yard.')
    + section('Inbound by train', 'On a train to the shop or its metro hub, soonest first', c.inbound, 'inbound', 'No trains bringing units to this shop.')
    + section('In the vicinity: shop truck candidates', 'Line point units near this shop, by arrival: in a yard now first, then by train ETA', c.vicinity, 'vicinity', 'No line point units near this shop.');
}

function renderSend(rec, keys) {
  const left = keys.filter((k) => !rec.shops[k]), lock = rec.lock;
  const committed = appState.plannedUnits.filter((u) => u.override && u.override.confirmedAddressed).length;
  const mpNow = appState.plannedUnits.filter((u) => u.override && u.override.manualShopOverride === 'MP').length;
  let html = `<div class="call-head"><div><div class="call-title">Lock in the commitments and send</div><div class="muted">${committed} locomotive(s) committed${mpNow ? ` and ${mpNow} handed to Motive Power` : ''} for the ${escapeHtml(appState.anchorDate)} report. Tomorrow's report is checked against the locked list; units still on a train that has not arrived are not counted as missed.</div>`
    + (left.length ? `<div class="call-warn">Not covered yet: ${left.map((k) => `<button type="button" class="link-btn" data-call-key="${k}">${escapeHtml(k)}</button>`).join(', ')}</div>` : '<div class="call-ok">Every shop is covered.</div>') + '</div>'
    + `<div class="call-actions"><button type="button" class="btn btn-sm btn-primary" id="callLockBtn" ${committed || mpNow ? '' : 'disabled'}>${lock ? '🔒 Re-lock with current commitments' : `🔒 Lock in ${committed} commitment(s)${mpNow ? ` + ${mpNow} MP` : ''}`}</button></div></div>`;
  if (lock) {
    const drift = lockDrift(lock, appState.plannedUnits);
    const changed = drift.added.length + drift.removed.length;
    const sum = lockSummary(lock, appState.plannedUnits);
    html += `<div class="call-lock-bar"><span class="badge badge-green">Locked by ${escapeHtml(lock.by)} · ${escapeHtml(new Date(lock.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))} · ${sum.total} unit(s)</span><span class="badge" id="callLockSummary">${sum.today} today · ${sum.tomorrow} tomorrow${sum.later ? ` · ${sum.later} later` : ''} · ${sum.mp} Motive Power</span>`
      + (changed ? `<span class="badge badge-amber" title="${escapeHtml([drift.added.length ? 'Added: ' + drift.added.join(', ') : '', drift.removed.length ? 'Removed: ' + drift.removed.join(', ') : ''].filter(Boolean).join(' · '))}">${changed} change(s) since the lock: re-lock to include them</span>` : '')
      + `<button type="button" class="btn btn-sm" id="callCopyToBtn">Copy "To:" (${escapeHtml(lockMailboxes(lock, appState.shopConfigs) || '—')})</button><button type="button" class="btn btn-sm" id="callCopyHtmlBtn" title="Copies the formatted summary: paste into a new Outlook message">Copy rich HTML</button><button type="button" class="btn btn-sm" id="callHtmlBtn">Download rich HTML (.html)</button><button type="button" class="btn btn-sm btn-primary" id="callEmlBtn" title="Opens in Outlook as a new message with the To: list and summary filled in">Export email (.eml)</button><button type="button" class="btn btn-sm" id="callCsvBtn">Download (.csv)</button></div>`
      + `<div class="call-email" id="callEmail">${buildCommitmentEmailHtml(lock, { units: appState.plannedUnits, shopConfigs: appState.shopConfigs, anchorDate: appState.anchorDate, calls: rec })}</div>`;
  }
  return html;
}

export function renderShopCalls() {
  const el = document.getElementById('callsView'); if (!el) return;
  const keys = callKeys(), rec = callsToday();
  if (!appState.callKey || (appState.callKey !== SEND && !keys.includes(appState.callKey))) appState.callKey = keys.find((k) => !rec.shops[k]) || SEND;
  const cnt = document.getElementById('shopCallProgress'); if (cnt) cnt.textContent = `${keys.filter((k) => rec.shops[k]).length}/${keys.length}`;
  if (appState.activeView !== 'calls') return;
  el.innerHTML = stepper(keys, rec, appState.callKey) + (appState.callKey === SEND ? renderSend(rec, keys) : renderShop(appState.callKey, rec, keys));
}
