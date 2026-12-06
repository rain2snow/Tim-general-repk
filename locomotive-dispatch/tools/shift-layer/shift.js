/* Shift layer for Locomotive Maintenance Dispatch.
 * Reads the app through window.dispatchApp and acts through the app's own events
 * (dispatch:assign / dispatch:deadhead / dispatch:swap) and action-plan store, so every
 * change it makes is saved, counted and carried in the session handoff file like any other. */
(() => {
  'use strict';
  const D = window.dispatchApp;
  if (!D || !D.app || !D.app.hubModel) return;
  const A = D.app;
  const KEY = {
    shift: 'cn-dispatch.shift.v1',
    desk: 'cn-dispatch.desk.v1',
    inbox: 'cn-dispatch.turnover-in.v1',
    pane: 'cn-dispatch.prio-pane.v1',
    badges: 'cn-dispatch.map-attention.v1',
  };
  const load = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
  const save = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const strip = h => String(h || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  const $ = (s, r = document) => r.querySelector(s);
  const state = (s) => (s === 'PQ' ? 'QC' : s);
  const place = k => { const s = A.stationsByKey[k]; return s ? `${s.station}, ${state(s.state)}` : String(k || '').replace('|', ', '); };
  const hubOf = id => A.hubModel.byId[id] || A.hubModel.hubs.find(h => h.id === id);
  const hubName = id => { const h = hubOf(id); return h ? h.name : id; };
  const fmtTime = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  const plural = (n, w, many = w + 's') => `${n} ${n === 1 ? w : many}`;
  /* The handoff note is a one-line <input>, which strips \n; U+2028 survives it and the JSON file. */
  const LS_BR = String.fromCharCode(0x2028);
  const toInput = s => String(s).replace(/\r?\n/g, LS_BR);
  const fromInput = s => String(s || '').split(LS_BR).join('\n');

  /* ---------- domain: one attention item per action, tiered ---------- */
  const TIERS = [
    { id: 'now', label: 'Act now', blurb: 'service at risk today' },
    { id: 'today', label: 'Today', blurb: 'fixable this shift' },
    { id: 'ahead', label: 'Plan ahead', blurb: 'coming due' },
  ];
  const tierRank = { now: 0, today: 1, ahead: 2 };
  const metaDays = (it, word) => { const m = (it.metas || []).map(x => x.t).join(' ').match(new RegExp(word + '\\s+(\\d+)D')); return m ? +m[1] : null; };
  const hasMeta = (it, t) => (it.metas || []).some(x => x.t === t);

  const fleetByLoco = () => A.locoIndex || {};
  const movedLocos = () => new Set([...Object.keys(A.deadheads || {}), ...Object.keys(A.assignments || {})]);

  /* Choose real units for an in-hub cover suggestion: the donor's spares of the right family first. */
  function pickCover(cover) {
    const fleet = fleetByLoco(), taken = movedLocos(), picks = [];
    for (const d of cover.from || []) {
      const s = A.stationsByKey[d.k];
      if (!s) continue;
      const pool = [...(s.spare || []).map(u => u.loco), ...(s.roster || []).filter(u => u.desig === 'Available' && !u.road && !u.slug && !u.hhp && u.op !== 'LD').map(u => u.loco)];
      const seen = new Set();
      let need = d.units;
      for (const loco of pool) {
        if (!need) break;
        if (seen.has(loco) || taken.has(loco)) continue;
        seen.add(loco);
        const f = fleet[loco];
        if (f && f.fam && d.fam && f.fam !== d.fam) continue;
        picks.push({ loco, model: f ? f.model : '', from: d.k, km: d.km, fam: d.fam });
        taken.add(loco);
        need--;
      }
    }
    return picks;
  }

  function inboundTransfer(hubId) {
    return (A.hubModel.strategic.transfers || []).filter(t => t.to === hubId);
  }

  function classify(it) {
    const kind = (it.actid || '').split(':')[0];
    const k = it.ref && it.ref.kind === 'station' ? it.ref.id : null;
    const base = { id: it.actid, kind, hub: it.hub, k, loco: it.loco, raw: it, sort: it.sort || 0 };
    if (kind === 'short') {
      const s = A.stationsByKey[k] || {};
      const need = +(String(it.model).match(/\d+/) || [0])[0] || s.shortfall || 0;
      if (!need && s.grp_primary && s.grp_primary !== k) {
        return {
          ...base, tier: 'ahead', label: 'SHARED POOL',
          title: `${place(k)} shares a pool with ${place(s.grp_primary)}`,
          why: `0 on hand here · pool needs ${s.grp_required}, has ${s.grp_have}`,
          fix: { text: `Cover the pool at ${place(s.grp_primary)}; its card carries the shortage.`, action: 'note' },
        };
      }
      const cover = it.cover || { from: [], uncovered: need };
      const picks = pickCover(cover);
      const uncovered = (cover.uncovered || 0) + Math.max(0, (need - (cover.uncovered || 0)) - picks.length);
      const tier = (s.have === 0 || uncovered > 0) ? 'now' : 'today';
      const donors = (cover.from || []).map(d => `${d.units} ${d.fam ? d.fam + ' ' : ''}from ${place(d.k)} (${d.km} km)`).join(' + ');
      const xf = inboundTransfer(it.hub)[0];
      return {
        ...base, tier, label: 'SHORT',
        title: `${place(k)} is short ${need}`,
        why: `${strip(it.text).split('—')[1] || ''}`.trim() + (s.captive_jobs ? ` · ${plural(s.captive_jobs, 'job')}` : ''),
        fix: picks.length
          ? { text: `Deadhead ${donors}` + (uncovered ? ` · ${uncovered} still uncovered` : ''), action: 'cover', picks, warn: !!uncovered }
          : { text: xf ? `No spare in hub. ${hubName(xf.from)} has surplus (${xf.units} unit${xf.units > 1 ? 's' : ''}, ${xf.km} km): plan a hub transfer.` : 'No spare in hub. Adjust the plan or find power outside the hub.', action: 'note', warn: true },
      };
    }
    if (kind === 'insp') {
      const od = metaDays(it, 'OVERDUE'), due = metaDays(it, 'DUE');
      const tier = it.overdue ? 'now' : (due != null && due <= 2 ? 'today' : 'ahead');
      const code = (strip(it.text).match(/—\s*(\w+) inspection/) || [])[1] || '';
      return {
        ...base, tier, label: it.overdue ? 'OVERDUE' : 'INSPECTION',
        title: `${it.loco} ${it.overdue ? `overdue ${od}d` : `due in ${due}d`} for ${code} inspection`,
        why: `${it.model} at ${place(k)}` + (hasMeta(it, 'NO SPARE') ? ' · no spare on hand to replace it' : ''),
        fix: { text: `Swap plan: send ${it.loco} to the shop terminal and bring a fit unit back. ${strip(it.hint).replace(/^Swap into /, 'Shop: ')}`, action: 'swap', warn: hasMeta(it, 'NO SPARE') },
      };
    }
    if (kind === 'retask') {
      return {
        ...base, tier: 'today', label: 'QUICK WIN',
        title: `Re-task ${it.loco} to ${place(k)}`,
        why: strip(it.text).split('—')[1] || '',
        fix: { text: `Assign ${it.loco} to ${place(k)}. It is already there, no movement needed.`, action: 'assign' },
      };
    }
    if (kind === 'dead') {
      const d = (A.data.dead || []).find(x => x.loco === it.loco) || {};
      const etr = (it.metas || []).map(x => x.t).find(t => /^ETR/.test(t));
      return {
        ...base, tier: 'today', label: 'DEAD UNIT', k: d.lockey || null,
        title: `${it.loco} is dead: route to ${d.tname || 'shop'}`,
        why: [d.model, d.notes, etr].filter(Boolean).join(' · '),
        fix: { text: `${strip(it.text)}. ${strip(it.hint)}. Log the train or move it is going on.`, action: 'note' },
      };
    }
    return null;
  }

  function strategicItems() {
    return (A.hubModel.strategic.transfers || []).map(t => {
      const to = hubOf(t.to) || {};
      return {
        id: t.actid, kind: 'xfer', hub: t.to, hub2: t.from, k: null, tier: (to.residualShort || 0) > 0 ? 'today' : 'ahead', label: 'HUB TRANSFER', sort: -t.units,
        title: `Move ${plural(t.units, 'unit')} ${hubName(t.from)} → ${hubName(t.to)}`,
        why: `${hubName(t.to)} is still short after covering its own stations · ${hubName(t.from)} has surplus · ${t.km} km`,
        fix: { text: `Pick ${plural(t.units, 'spare unit')} at ${hubName(t.from)} and log the move.`, action: 'note' },
        raw: t,
      };
    });
  }

  const status = id => { try { if (A.store.get(id + ':done') === '1') return 'done'; const n = A.store.get(id); return n && String(n).trim() ? 'planned' : 'open'; } catch { return 'open'; } };
  const noteOf = id => { try { return A.store.get(id) || ''; } catch { return ''; } };

  function allItems() {
    const tac = Object.values(A.hubModel.tactical || {}).flat().map(classify).filter(Boolean);
    return [...tac, ...strategicItems()].map(x => ({ ...x, st: status(x.id), note: noteOf(x.id) }))
      .sort((a, b) => tierRank[a.tier] - tierRank[b.tier] || a.sort - b.sort);
  }

  /* ---------- desk filter (which part of the network is mine) ---------- */
  let desk = load(KEY.desk, { region: '', hub: '' });
  const inDesk = it => {
    if (desk.hub) return it.hub === desk.hub || it.hub2 === desk.hub;
    if (desk.region) { const hs = [it.hub, it.hub2].map(hubOf).filter(Boolean); return hs.some(h => h.region === desk.region); }
    return true;
  };

  /* ---------- shift + log ---------- */
  let shift = load(KEY.shift, null);
  function log(text, id) {
    if (!shift) return;
    shift.log = [...(shift.log || []), { at: new Date().toISOString(), text, id: id || '' }];
    save(KEY.shift, shift);
  }
  function setNote(id, text, done) {
    A.store.set(id, text || '');
    if (done != null) done ? A.store.set(id + ':done', '1') : A.store.remove(id + ':done');
  }

  /* ---------- actions ---------- */
  const fire = (name, detail) => document.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
  const toast = msg => {
    const t = document.createElement('div');
    t.className = 'sx-toast'; t.textContent = msg; document.body.appendChild(t);
    setTimeout(() => t.parentNode && t.parentNode.removeChild(t), 2600);
  };
  function showView(v) { const b = $(`[data-view="${v}"]`); if (b && !b.classList.contains('on')) b.click(); }

  let map = null;
  function getMap() {
    if (map) return map;
    for (const m of Object.values(D.markers.markerByKey || {})) if (m && m._map) return (map = m._map);
    return null;
  }
  function focus(it) {
    showView('console');
    const m = getMap(); if (!m) return;
    let mk = null, ll = null;
    if (it.kind === 'dead') mk = (D.markers.deadByLoco || {})[it.loco];
    if (!mk && it.k) mk = D.markers.markerByKey[it.k];
    if (mk && mk.getLatLng) ll = mk.getLatLng();
    if (!ll && it.kind === 'xfer') {
      const a = hubOf(it.hub2), b = hubOf(it.hub);
      if (a && b) { m.flyToBounds([[a.lat, a.lng], [b.lat, b.lng]], { padding: [80, 80], duration: 0.8 }); return; }
    }
    if (!ll) return;
    m.flyTo(ll, Math.max(m.getZoom(), 7), { duration: 0.8 });
    if (mk && mk.openPopup) m.once('moveend', () => mk.openPopup());
  }
  function openPlanEditor(k) {
    showView('plan');
    setTimeout(() => {
      const reg = $('#pl-region'); if (reg && reg.value) { reg.value = ''; reg.dispatchEvent(new Event('change', { bubbles: true })); }
      const q = $('#pl-q'); if (q && q.value) { q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })); }
      const row = document.querySelector(`#pl-table tr[data-k="${CSS.escape(k)}"]`);
      if (row) { row.scrollIntoView({ block: 'center' }); row.click(); }
    }, 60);
  }

  function applyFix(it, form) {
    if (it.fix.action === 'cover') {
      const locos = [...form.querySelectorAll('input[name=u]:checked')].map(i => i.value);
      if (!locos.length) { toast('Tick at least one unit.'); return false; }
      const eta = form.querySelector('[name=eta]').value.trim(), note = form.querySelector('[name=note]').value.trim();
      fire('dispatch:deadhead', { action: 'add', locos, to: it.k, eta, note: note || `Cover ${place(it.k)} short`, station: null });
      const text = `Deadhead ${locos.join(', ')} → ${place(it.k)}${eta ? ` (ETA ${eta})` : ''}`;
      setNote(it.id, text + (note ? ` · ${note}` : ''));
      toast(`Planned: ${text}`);
      return true;
    }
    if (it.fix.action === 'assign') {
      fire('dispatch:assign', { loco: it.loco, k: it.k, note: 'Re-task from Priorities', station: null });
      setNote(it.id, `Assigned ${it.loco} to ${place(it.k)}`, true);
      toast(`${it.loco} assigned to ${place(it.k)}`);
      return true;
    }
    if (it.fix.action === 'swap') {
      showView('console');
      fire('dispatch:swap', { action: 'new', point: it.k, units: [it.loco] });
      return true;
    }
    return false;
  }

  /* ---------- priorities panel ---------- */
  let pane = load(KEY.pane, 'prio');
  let tierFilter = '';
  let openForm = null; // { id, type: 'fix' | 'note' }
  const shown = { now: 15, today: 15, ahead: 10, done: 0 };
  let right, panel, switchBar;

  function mountPanel() {
    right = $('#right'); if (!right) return false;
    switchBar = document.createElement('div');
    switchBar.className = 'sx-switch';
    switchBar.innerHTML = `<button data-sx="prio" title="Network-wide priorities with a recommended fix for each">★ Priorities <span class="b" id="sx-c-prio">0</span></button><button data-sx="queue" title="The original action queue, by region and hub">Queue by hub</button>`;
    right.insertBefore(switchBar, $('.qhead', right));
    panel = document.createElement('div');
    panel.id = 'sx-prio';
    right.appendChild(panel);
    switchBar.addEventListener('click', e => { const b = e.target.closest('[data-sx]'); if (b) setPane(b.dataset.sx); });
    panel.addEventListener('click', onPanelClick);
    panel.addEventListener('change', onPanelChange);
    setPane(pane);
    return true;
  }
  function setPane(p) {
    pane = p; save(KEY.pane, p);
    right.classList.toggle('sx-prio-on', p === 'prio');
    switchBar.querySelectorAll('[data-sx]').forEach(b => b.classList.toggle('on', b.dataset.sx === p));
  }

  function planEdits() {
    const ref = new Map((A.reference.plan.plan || []).map(r => [r.k, r]));
    const out = [];
    for (const r of (A.plan.plan || [])) {
      const o = ref.get(r.k);
      if (!o) { out.push({ k: r.k, text: `added · requires ${r.required}` }); continue; }
      const diffs = [];
      if (o.required !== r.required) diffs.push(`required ${o.required} → ${r.required}`);
      if (JSON.stringify(o.rbd) !== JSON.stringify(r.rbd)) diffs.push('day-of-week changed');
      if ((o.trains || []).length !== (r.trains || []).length) diffs.push(`jobs ${(o.trains || []).length} → ${(r.trains || []).length}`);
      if (diffs.length) out.push({ k: r.k, text: diffs.join(', ') });
    }
    const keys = new Set((A.plan.plan || []).map(r => r.k));
    for (const o of ref.values()) if (!keys.has(o.k)) out.push({ k: o.k, text: 'removed from plan' });
    const rehome = Object.keys((A.plan.meta && A.plan.meta.base2home_overrides) || {}).length;
    return { list: out, rehome };
  }

  function cardHtml(it) {
    const h = hubOf(it.hub);
    const st = it.st === 'open' ? '' : `<span class="sx-st ${it.st}">${it.st === 'done' ? '✓ done' : 'planned'}</span>`;
    const fixBtn = {
      cover: `<button class="sx-btn pri" data-a="fix">Deadhead ${plural((it.fix.picks || []).length, 'unit')}…</button>`,
      assign: `<button class="sx-btn pri" data-a="fix">Assign ${esc(it.loco)}</button>`,
      swap: `<button class="sx-btn pri" data-a="fix">Plan swap…</button>`,
      note: `<button class="sx-btn pri" data-a="note">Log plan…</button>`,
    }[it.fix.action];
    let form = '';
    if (openForm && openForm.id === it.id) {
      if (openForm.type === 'fix' && it.fix.action === 'cover') {
        form = `<div class="sx-form" data-form="fix">
          <div class="muted">These units will count at ${esc(place(it.k))} once saved (manual deadhead).</div>
          ${it.fix.picks.map(p => `<label><input type="checkbox" name="u" value="${esc(p.loco)}" checked> <b>${esc(p.loco)}</b> ${esc(p.model)} · from ${esc(place(p.from))} · ${p.km} km</label>`).join('')}
          <div class="row"><input type="text" name="eta" placeholder="ETA (e.g. 12/07 14:00)"><input type="text" name="note" placeholder="Train / note"></div>
          <div class="row"><button class="sx-btn pri" data-a="confirm">Save deadhead</button><button class="sx-btn ghost" data-a="cancel">Cancel</button></div>
        </div>`;
      } else {
        form = `<div class="sx-form" data-form="note">
          <textarea name="note" rows="2" placeholder="What's the plan? e.g. on train A461, ETA 14:00">${esc(it.note)}</textarea>
          <div class="row"><button class="sx-btn pri" data-a="savenote">Save</button><button class="sx-btn" data-a="savedone">Save &amp; mark done</button><button class="sx-btn ghost" data-a="cancel">Cancel</button></div>
        </div>`;
      }
    }
    return `<div class="sx-card t-${it.tier} st-${it.st}" data-id="${esc(it.id)}">
      <div class="sx-top"><span class="sx-kind">${it.label}</span><span>${esc(h ? `${h.name} · ${h.region}` : it.hub || '')}</span>${st}</div>
      <div class="sx-title" data-a="map" title="Show on map">${esc(it.title)}</div>
      <div class="sx-why">${esc(it.why)}</div>
      <div class="sx-fix${it.fix.warn ? ' warn' : ''}"><b>Best fix</b>${esc(it.fix.text)}</div>
      ${it.note ? `<div class="sx-noteline">“${esc(it.note)}”</div>` : ''}
      <div class="sx-acts">
        ${it.st === 'done' ? `<button class="sx-btn" data-a="reopen">Reopen</button>` : fixBtn}
        <button class="sx-btn" data-a="map">Map</button>
        ${it.k ? `<button class="sx-btn" data-a="plan" title="Open this location in the Captive Plan editor">Adjust plan</button>` : ''}
        ${it.fix.action !== 'note' && it.st !== 'done' ? `<button class="sx-btn" data-a="note">Note</button>` : ''}
        ${it.st !== 'done' ? `<button class="sx-btn ghost" data-a="done" title="Mark handled">✓ Done</button>` : ''}
      </div>${form}
    </div>`;
  }

  function inboxHtml() {
    const ib = load(KEY.inbox, null);
    if (!ib || ib.ack) return '';
    return `<div class="sx-inbox"><h4>Turnover from ${esc(ib.by || 'previous shift')}${ib.at ? ` · ${esc(fmtTime(ib.at))}` : ''}</h4>
      <pre>${esc(ib.note || '(no note)')}</pre>
      <button class="sx-btn pri" data-a="ack">Got it, start my shift</button></div>`;
  }

  let items = [];
  function render() {
    if (!panel) return;
    items = allItems();
    const mine = items.filter(inDesk);
    const open = mine.filter(x => x.st !== 'done');
    const cnt = { now: 0, today: 0, ahead: 0, done: mine.length - open.length };
    open.forEach(x => cnt[x.tier]++);
    $('#sx-c-prio').textContent = cnt.now + cnt.today;
    const regions = ['East', 'West', 'South'];
    const hubs = A.hubModel.hubs.filter(h => !desk.region || h.region === desk.region);
    const pe = planEdits();
    let html = inboxHtml();
    html += `<div class="sx-desk"><span class="lbl">My desk</span>
      <button class="sx-chip${!desk.region && !desk.hub ? ' on' : ''}" data-desk="">Network</button>
      ${regions.map(r => `<button class="sx-chip${desk.region === r && !desk.hub ? ' on' : ''}" data-desk="${r}">${r}</button>`).join('')}
      <select data-deskhub><option value="">All hubs</option>${hubs.map(h => `<option value="${h.id}"${desk.hub === h.id ? ' selected' : ''}>${esc(h.name)}</option>`).join('')}</select></div>`;
    html += `<div class="sx-tiles">${[...TIERS, { id: 'done', label: 'Done' }].map(t => `<button class="sx-tile t-${t.id}${tierFilter === t.id ? ' on' : ''}" data-tier="${t.id}"><b>${cnt[t.id]}</b><span>${t.label}</span></button>`).join('')}</div>`;
    const groups = tierFilter === 'done' ? [{ id: 'done', label: 'Done this session', blurb: 'click Reopen to undo' }] : TIERS.filter(t => !tierFilter || t.id === tierFilter);
    for (const t of groups) {
      const list = t.id === 'done' ? mine.filter(x => x.st === 'done') : open.filter(x => x.tier === t.id);
      if (!list.length) continue;
      const lim = shown[t.id] || 999;
      html += `<div class="sx-h t-${t.id}">${t.label} · ${list.length}<small>${t.blurb}</small></div>`;
      html += list.slice(0, lim || list.length).map(cardHtml).join('');
      if (lim && list.length > lim) html += `<button class="sx-btn sx-more" data-more="${t.id}">Show ${list.length - lim} more</button>`;
    }
    if (!open.length && tierFilter !== 'done') html += `<div class="sx-h t-done">Nothing needs you on this desk</div>`;
    html += `<details class="sx-planedits"${pe.list.length ? '' : ''}><summary>Captive plan edits in effect · ${pe.list.length}${pe.rehome ? ` · ${plural(pe.rehome, 'train re-homing')}` : ''}</summary>
      ${pe.list.length ? `<ul>${pe.list.map(e => `<li><a data-plank="${esc(e.k)}">${esc(place(e.k))}</a> ${esc(e.text)}</li>`).join('')}</ul>` : '<p class="sx-why">Using the built-in plan. Use “Adjust plan” on any card, or the Captive Plan tab, to change a location’s requirement.</p>'}
    </details>`;
    const y = right.scrollTop;
    panel.innerHTML = html;
    right.scrollTop = y;
    renderBadges(mine.filter(x => x.st !== 'done'));
    renderShiftChip();
  }

  const byId = id => items.find(x => x.id === id);
  function onPanelClick(e) {
    const t = e.target;
    const desk1 = t.closest('[data-desk]');
    if (desk1) { desk = { region: desk1.dataset.desk, hub: '' }; save(KEY.desk, desk); return render(); }
    const tier = t.closest('[data-tier]');
    if (tier) { tierFilter = tierFilter === tier.dataset.tier ? '' : tier.dataset.tier; return render(); }
    const more = t.closest('[data-more]');
    if (more) { shown[more.dataset.more] = 0; return render(); }
    const pk = t.closest('[data-plank]');
    if (pk) return openPlanEditor(pk.dataset.plank);
    const a = t.closest('[data-a]');
    if (!a) return;
    if (a.dataset.a === 'ack') { const ib = load(KEY.inbox, {}); save(KEY.inbox, { ...ib, ack: true }); if (!shift) openShiftDialog(); return render(); }
    const card = a.closest('.sx-card'); const it = card && byId(card.dataset.id);
    if (!it) return;
    switch (a.dataset.a) {
      case 'map': return focus(it);
      case 'plan': return openPlanEditor(it.k);
      case 'fix':
        if (it.fix.action === 'cover') { openForm = { id: it.id, type: 'fix' }; return render(); }
        if (applyFix(it)) setTimeout(render, 120);
        return;
      case 'note': openForm = { id: it.id, type: 'note' }; render(); { const ta = panel.querySelector('.sx-form textarea'); ta && ta.focus(); } return;
      case 'cancel': openForm = null; return render();
      case 'confirm': if (applyFix(it, card.querySelector('[data-form=fix]'))) { openForm = null; setTimeout(render, 120); } return;
      case 'savenote': case 'savedone': {
        const v = card.querySelector('[data-form=note] textarea').value.trim();
        const done = a.dataset.a === 'savedone';
        setNote(it.id, v, done ? true : null);
        log(`${done ? 'Done' : 'Note'}: ${it.title}${v ? ` · ${v}` : ''}`, it.id);
        openForm = null; return render();
      }
      case 'done': setNote(it.id, it.note || 'Handled', true); log(`Done: ${it.title}`, it.id); return render();
      case 'reopen': A.store.remove(it.id + ':done'); log(`Reopened: ${it.title}`, it.id); return render();
    }
  }
  function onPanelChange(e) {
    if (e.target.matches('[data-deskhub]')) {
      desk = { region: desk.region, hub: e.target.value }; save(KEY.desk, desk); render();
      const h = hubOf(desk.hub), m = getMap();
      if (h && m) { const pts = h.stations.map(k => A.stationsByKey[k]).filter(s => s && s.lat).map(s => [s.lat, s.lng]); if (pts.length) m.flyToBounds(pts, { padding: [40, 40], duration: 0.8 }); }
    }
  }

  /* ---------- map attention: hub badges + pulse on act-now locations ---------- */
  let badgeLayer = null, badgesOn = load(KEY.badges, true), tog = null;
  function renderBadges(open) {
    const m = getMap(); if (!m || !window.L) return;
    if (!badgeLayer) {
      badgeLayer = L.layerGroup();
      tog = document.createElement('button');
      tog.className = 'sx-maptog';
      tog.addEventListener('click', () => { badgesOn = !badgesOn; save(KEY.badges, badgesOn); render(); });
      ($('#mapwrap') || m.getContainer()).appendChild(tog);
    }
    tog.textContent = badgesOn ? '★ Attention on map: on' : '★ Attention on map: off';
    badgeLayer.clearLayers();
    if (!badgesOn) { m.removeLayer(badgeLayer); return; }
    if (!m.hasLayer(badgeLayer)) badgeLayer.addTo(m);
    const perHub = {};
    open.forEach(x => { const h = perHub[x.hub] = perHub[x.hub] || { n: 0, tier: 'ahead' }; h.n++; if (tierRank[x.tier] < tierRank[h.tier]) h.tier = x.tier; });
    for (const [id, v] of Object.entries(perHub)) {
      const h = hubOf(id); if (!h || h.lat == null) continue;
      const mk = L.marker([h.lat, h.lng], { icon: L.divIcon({ className: '', html: `<div class="sx-hb t-${v.tier}" title="${esc(h.name)}: ${v.n} open"><b>${v.n}</b>${esc(h.name)}</div>`, iconSize: null }), zIndexOffset: 2000, riseOnHover: true });
      mk.on('click', () => { desk = { region: h.region, hub: id }; save(KEY.desk, desk); setPane('prio'); render(); });
      badgeLayer.addLayer(mk);
    }
    const seen = new Set();
    open.filter(x => x.tier === 'now' && x.k).forEach(x => {
      if (seen.has(x.k)) return; seen.add(x.k);
      const s = A.stationsByKey[x.k]; if (!s || s.lat == null) return;
      badgeLayer.addLayer(L.marker([s.lat, s.lng], { icon: L.divIcon({ className: '', html: '<div class="sx-pulse"></div>', iconSize: null }), interactive: false, keyboard: false }));
    });
  }

  /* ---------- shift chip, start / turnover dialog ---------- */
  let chip = null;
  function renderShiftChip() {
    if (!chip) {
      chip = document.createElement('button');
      chip.id = 'sx-shift';
      chip.addEventListener('click', openShiftDialog);
      const anchor = $('#reloadbtn');
      anchor ? anchor.parentNode.insertBefore(chip, anchor) : document.body.appendChild(chip);
    }
    const moves = shift ? shiftMoves().length + (shift.log || []).length : 0;
    chip.className = shift ? 'live' : '';
    chip.innerHTML = shift ? `<span class="dot"></span>${esc(shift.by)} · ${plural(moves, 'entry', 'entries')} · Hand over ▸` : 'Start shift ▸';
    chip.title = shift ? `On shift since ${fmtTime(shift.start)}. Click to prepare the turnover.` : 'Start your shift to track what you change for the next dispatcher';
  }

  function shiftMoves() {
    const since = shift ? shift.start : '';
    const after = at => !since || (at && at >= since);
    const out = [];
    Object.entries(A.assignments || {}).forEach(([loco, a]) => after(a.at) && out.push({ at: a.at, text: a.k ? `Assigned ${loco} to ${place(a.k)}${a.note ? ` · ${a.note}` : ''}` : `Released ${loco}` }));
    const dh = {};
    Object.entries(A.deadheads || {}).forEach(([loco, d]) => {
      if (!after(d.at)) return;
      const g = dh[[d.at, d.to, d.eta, d.note].join('|')] = dh[[d.at, d.to, d.eta, d.note].join('|')] || { ...d, locos: [] };
      g.locos.push(loco);
    });
    Object.values(dh).forEach(d => out.push({ at: d.at, text: `Deadhead ${d.locos.join(', ')} → ${place(d.to)}${d.eta ? ` ETA ${d.eta}` : ''}${d.note ? ` · ${d.note}` : ''}` }));
    (A.swaps || []).forEach(w => after(w.at) && out.push({ at: w.at, text: `Swap plan ${w.id}: ${place(w.point)} ⇄ ${place(w.base)} · to shop ${w.toHub.join(', ') || '—'} · back ${w.toPoint.join(', ') || '—'}${w.eta ? ` ETA ${w.eta}` : ''}` }));
    (A.consists || []).forEach(c => after(c.at) && out.push({ at: c.at, text: `Consist ${c.name || c.id} at ${place(c.k)}: ${c.units.join('+')}` }));
    return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  }

  function turnoverText(note) {
    const all = allItems();
    const open = all.filter(x => x.st !== 'done');
    const c = t => open.filter(x => x.tier === t).length;
    const sys = A.hubModel.strategic.system || {};
    const shortHubs = A.hubModel.hubs.filter(h => h.residualShort > 0).map(h => `${h.name} (−${h.residualShort})`);
    const L1 = [];
    L1.push('LOCOMOTIVE DISPATCH · SHIFT TURNOVER');
    L1.push(`From: ${shift ? shift.by : '—'}   Shift: ${shift ? fmtTime(shift.start) : '—'} → ${fmtTime(new Date().toISOString())}   STP snapshot: ${(A.data.meta || {}).snapshot || '—'}`);
    L1.push(`Desk: ${desk.hub ? hubName(desk.hub) : desk.region || 'whole network'}`);
    L1.push('');
    L1.push(`NETWORK: ${c('now')} act now · ${c('today')} today · ${c('ahead')} plan ahead · required ${sys.required ?? '—'}, on hand ${sys.have ?? '—'}`);
    L1.push(`Hubs still short after own cover: ${shortHubs.length ? shortHubs.join(', ') : 'none'}`);
    const moves = [...shiftMoves(), ...((shift && shift.log) || [])].sort((a, b) => String(a.at).localeCompare(String(b.at)));
    L1.push('', `DONE / MOVES THIS SHIFT (${moves.length})`);
    moves.forEach(m => L1.push(` • ${fmtTime(m.at)}  ${m.text}`));
    if (!moves.length) L1.push(' • none');
    const planned = open.filter(x => x.st === 'planned');
    L1.push('', `IN PROGRESS (${planned.length})`);
    planned.forEach(x => L1.push(` • ${x.title} · ${x.note}`));
    if (!planned.length) L1.push(' • none');
    const crit = open.filter(x => x.tier === 'now' && x.st === 'open');
    L1.push('', `ACT NOW, NOT YET ADDRESSED (${crit.length})`);
    crit.slice(0, 15).forEach(x => L1.push(` • ${x.title} (${hubName(x.hub)}) · fix: ${x.fix.text}`));
    if (crit.length > 15) L1.push(` • …and ${crit.length - 15} more (see ★ Priorities)`);
    if (!crit.length) L1.push(' • none');
    const pe = planEdits();
    L1.push('', `CAPTIVE PLAN EDITS IN EFFECT (${pe.list.length}${pe.rehome ? `, ${plural(pe.rehome, 'train re-homing')}` : ''})`);
    pe.list.slice(0, 20).forEach(e => L1.push(` • ${place(e.k)}: ${e.text}`));
    if (!pe.list.length) L1.push(' • built-in plan');
    if (note && note.trim()) L1.push('', 'NOTE', note.trim());
    return L1.join('\n');
  }

  function modal(html) {
    const m = document.createElement('div');
    m.className = 'sx-modal';
    m.innerHTML = `<div class="sx-dlg" role="dialog" aria-modal="true">${html}</div>`;
    m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) close(); });
    const onKey = e => { if (e.key === 'Escape') close(); };
    function close() { document.removeEventListener('keydown', onKey); m.parentNode && m.parentNode.removeChild(m); }
    document.addEventListener('keydown', onKey);
    document.body.appendChild(m);
    return { el: m, close };
  }

  function openShiftDialog() {
    if (!shift) {
      const last = (load(KEY.inbox, {}) || {});
      const prev = (() => { try { return $('#ho-by').value || localStorage.getItem('cn-dispatch.last-by') || ''; } catch { return ''; } })();
      const d = modal(`<header><h3>Start shift</h3><button class="sx-btn ghost" data-close>✕</button></header>
        <div class="body"><div class="grid"><label for="sx-by">Your name</label><input type="text" id="sx-by" value="${esc(prev)}" placeholder="e.g. T. Chung">
        <span></span><span class="hint">Everything you assign, deadhead, swap or note from now on goes into your turnover for the next dispatcher.${last.by && !last.ack ? ` A turnover from ${esc(last.by)} is waiting in ★ Priorities.` : ''}</span></div></div>
        <footer><button class="sx-btn ghost" data-close>Cancel</button><button class="sx-btn pri" id="sx-start">Start shift</button></footer>`);
      const go = () => {
        const by = $('#sx-by', d.el).value.trim(); if (!by) { $('#sx-by', d.el).focus(); return; }
        shift = { by, start: new Date().toISOString(), log: [] };
        save(KEY.shift, shift);
        try { localStorage.setItem('cn-dispatch.last-by', by); } catch {}
        d.close(); render(); toast(`Shift started · ${by}`);
      };
      $('#sx-start', d.el).addEventListener('click', go);
      $('#sx-by', d.el).addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      setTimeout(() => $('#sx-by', d.el).focus(), 30);
      return;
    }
    const d = modal(`<header><h3>Hand over shift</h3><button class="sx-btn ghost" data-close>✕</button></header>
      <div class="body">
        <label class="hint" for="sx-note">Note for the next dispatcher</label>
        <textarea id="sx-note" rows="3" placeholder="Anything they must know: calls pending, crews, weather, units to watch…">${esc(shift.draft || '')}</textarea>
        <pre id="sx-preview"></pre>
        <div class="hint">“Export handoff file” saves a session file with all your assignments, deadheads, consists, swap plans, plan edits and notes, with this turnover inside it. When the next dispatcher imports it (⇅ Data &amp; handoff), the turnover opens at the top of ★ Priorities.</div>
      </div>
      <footer>
        <button class="sx-btn ghost" id="sx-end" title="Clear the shift without exporting">End shift without handover</button>
        <button class="sx-btn" id="sx-copy">Copy text</button>
        <button class="sx-btn pri" id="sx-export">Export handoff file &amp; end shift</button>
      </footer>`);
    const noteEl = $('#sx-note', d.el), pre = $('#sx-preview', d.el);
    const upd = () => { pre.textContent = turnoverText(noteEl.value); shift.draft = noteEl.value; save(KEY.shift, shift); };
    noteEl.addEventListener('input', upd); upd();
    $('#sx-copy', d.el).addEventListener('click', async () => {
      const txt = turnoverText(noteEl.value);
      try { await navigator.clipboard.writeText(txt); toast('Turnover copied. Paste it into email or Teams.'); }
      catch { const r = document.createRange(); r.selectNodeContents(pre); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast('Text selected. Press Ctrl+C.'); }
    });
    $('#sx-export', d.el).addEventListener('click', () => {
      const by = $('#ho-by'), hn = $('#ho-note'), ex = $('#ho-export');
      if (!by || !hn || !ex) { toast('Handoff export is not available in this build.'); return; }
      by.value = shift.by; hn.value = toInput(turnoverText(noteEl.value));
      ex.click();
      shift = null; save(KEY.shift, null);
      d.close(); render(); toast('Handoff file exported. Send it to the next dispatcher.');
    });
    $('#sx-end', d.el).addEventListener('click', () => { if (!confirm('End your shift without exporting a handoff file?')) return; shift = null; save(KEY.shift, null); d.close(); render(); });
  }

  /* ---------- incoming turnover: capture the note from an imported session file ---------- */
  let pendingIn = null;
  function watchImport() {
    const f = $('#ho-file'), prev = $('#ho-preview');
    if (!f || !prev) return;
    // capture phase: the app's own handler clears the input once it has read the file
    document.addEventListener('change', e => {
      if (e.target !== f) return;
      const file = f.files && f.files[0]; if (!file) return;
      const r = new FileReader();
      r.onload = () => { try { const b = JSON.parse(r.result); pendingIn = { by: b.by || '', note: fromInput(b.note), at: b.exportedAt || (file.lastModified ? new Date(file.lastModified).toISOString() : ''), file: file.name }; } catch { pendingIn = null; } };
      r.readAsText(file);
    }, true);
    new MutationObserver(() => {
      if (pendingIn && /Session applied/.test(prev.textContent)) {
        if (pendingIn.by || pendingIn.note) { save(KEY.inbox, { ...pendingIn, receivedAt: new Date().toISOString(), ack: false }); setPane('prio'); }
        pendingIn = null;
        setTimeout(render, 150);
      }
    }).observe(prev, { childList: true, subtree: true, characterData: true });
  }

  /* ---------- keep in sync with the app: re-render when its model or plans change ---------- */
  let sig = '';
  function signature() {
    let store = '';
    try { store = JSON.stringify(A.store.entries(/^(dead|short|insp|retask|xfer):/)); } catch {}
    return [A.hubModel && A.hubModel.tactical ? Object.keys(A.hubModel.tactical).length : 0, Object.values(A.hubModel.tactical || {}).flat().length, JSON.stringify(A.deadheads).length, JSON.stringify(A.assignments).length, JSON.stringify(A.swaps).length, JSON.stringify(A.consists).length, store.length, A.plan && A.plan.plan && A.plan.plan.length].join('|');
  }
  let lastModel = null;
  function tick() {
    if (panel && panel.contains(document.activeElement) && openForm) return; // don't redraw under typing
    const s = signature();
    if (s !== sig || A.hubModel !== lastModel) { sig = s; lastModel = A.hubModel; render(); }
  }

  if (mountPanel()) {
    watchImport();
    render();
    setInterval(tick, 900);
    if (load(KEY.inbox, null) && !load(KEY.inbox, {}).ack) setPane('prio');
  }
  window.dispatchShift = { render, turnoverText, allItems };
})();
