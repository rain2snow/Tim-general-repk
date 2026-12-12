/**
 * Outlook-safe HTML for the regional LRC emails (View 2) and the compliance audit table (View 3).
 * Tables and inline styles only: no flex or grid, so the copy pastes cleanly into Outlook.
 */
import { SHOP_CODES, SHOP_SET, EXCEPTION_ACTIONS, DAY_BUCKET_KEYS, LRC_POOL_KEYS, DAY_SHORT_LABELS, SECTION_SHORT_NAMES, WEEKDAYS_UTC, MONTHS_UTC, POOL_BADGE_LABELS, LRC_GROUPS } from './constants.js';
import { Canonicalizer } from './canonicalize.js';
import { TriageAllocator, isLrcShopEligible, isSeparatedDay0MissBackup } from './allocate.js';
import { StateVault } from './vault.js';
import { escapeHtml, shortTierLabel, humanActionLabel, humanCategoryLabel, formatStationDisplay, friendlyLocationShort, formatDayOffsetToken, formatEmailEtaText } from './format.js';

export const OUTLOOK_TABLE_HEAD = `<tr style="background-color:#EEEEEE;color:#202124;text-align:left;"><th style="padding:7px 8px;border:1px solid #DADCE0;">Unit</th><th style="padding:7px 8px;border:1px solid #DADCE0;">Type</th><th style="padding:7px 8px;border:1px solid #DADCE0;">Situation</th><th style="padding:7px 8px;border:1px solid #DADCE0;">Shop Instruction</th><th style="padding:7px 8px;border:1px solid #DADCE0;">Work Type</th><th style="padding:7px 8px;border:1px solid #DADCE0;text-align:right;">T/O Hrs</th><th style="padding:7px 8px;border:1px solid #DADCE0;">Train / Yard &amp; ETA</th><th style="padding:7px 8px;border:1px solid #DADCE0;">Defect &amp; Shift Notes</th></tr>`;
export function formatUtcCalendarDate(e, a) { const d = new Date((e + a) * 86400000); return `${WEEKDAYS_UTC[d.getUTCDay()]} ${MONTHS_UTC[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}, ${d.getUTCFullYear()}`; }
export function buildDayBannerTitle(dk, ad) {
  const e0 = Canonicalizer.parseEpochDay(ad) || 0;
  if (dk === 'DAY_0') return `TODAY — ${formatUtcCalendarDate(e0, 0)} (Day 0: In-Yard Now & Arriving Today)`;
  if (dk === 'DAY_1') return `TOMORROW — ${formatUtcCalendarDate(e0, 1)} (+1d Inbound)`;
  if (dk === 'DAY_2') return `DAY +2 — ${formatUtcCalendarDate(e0, 2)} (+2d Inbound)`;
  if (dk === 'DAY_3') return `DAY +3 — ${formatUtcCalendarDate(e0, 3)} (+3d Inbound)`;
  return `EXTENDED INBOUND WATCH — ${formatUtcCalendarDate(e0, 4)}+ (4+ Days Out · 0 Slots Deducted)`;
}
export function formatLrcVectorCell(u, sep) {
  const pf = friendlyLocationShort(u.canonPresent);
  if (u.isPresentYardCapture && !u.train) return `In Yard Now @ ${escapeHtml(pf)} (0d · ${u.hoursAtPresent}h dwell)`;
  if (u.isPresentYardCapture && u.train) {
    const l1 = `<div><strong>At ${escapeHtml(pf)} Now (0d · ${u.hoursAtPresent}h dwell)</strong></div>`;
    if (u.outboundMissFallback) {
      const fb = u.outboundMissFallback, ot = formatDayOffsetToken(fb.destEtaOffsetDays), df = friendlyLocationShort(fb.canonDest);
      if (fb.hasRepairDestFallback) return `${l1}<div style="margin-top:3px;"><span style="display:inline-block;padding:2px 6px;background-color:#EFF6FF;border:1px solid #BFDBFE;color:#1E40AF;font-weight:bold;font-size:11px;">${escapeHtml(`Outbound ${fb.outboundTrain} -> IF MISSED${sep ? ' TODAY' : ''} (0d): ${sep ? 'Arrives' : 'At'} ${fb.fallbackShop} (${df}) in ${ot}`)}</span></div>`;
      return `${l1}<div style="margin-top:3px;"><span style="display:inline-block;padding:2px 6px;background-color:#FEF2F2;border:1px solid #FECACA;color:#991B1B;font-weight:bold;font-size:11px;">${escapeHtml(`Outbound ${fb.outboundTrain} -> MUST INTERCEPT TODAY (0d): ${formatStationDisplay(fb.canonDest)} (${ot})${fb.blockReason ? ' [' + fb.blockReason + ']' : ''}`)}</span></div>`;
    }
    return `${l1}<div style="font-size:11px;color:#52565B;">Local ${escapeHtml(u.train)} @ ${escapeHtml(pf)} (0d)</div>`;
  }
  return !u.train ? `Stationary @ ${escapeHtml(formatStationDisplay(u.canonPresent))} (Remote -&gt; ${escapeHtml(u.targetShop || 'Unassigned')})` : `${escapeHtml(u.train)} -&gt; ${escapeHtml(formatStationDisplay(u.canonDest))} · ${escapeHtml(formatEmailEtaText(u))}`;
}
export function renderOutlookTableRows(list, isExc, emptyMsg, isSep) {
  if (!list.length) return `<tr><td colspan="8" style="padding:10px;border:1px solid #DADCE0;color:#52565B;font-style:italic;">${escapeHtml(emptyMsg || 'None scheduled in current window.')}</td></tr>`;
  return list.map(u => {
    const isFra = u.isFraOverdue || u.action === 'FLAG_FRA_COMPLIANCE_INTERCEPT';
    const bg = isFra ? '#FEE2E2' : (isSep ? '#EFF6FF' : (isExc ? '#FEF3C7' : '#FFFFFF')), tc = isFra ? '#991B1B' : '#202124';
    const poolTag = isSep ? ` <span style="font-family:Consolas,monospace;font-size:10.5px;color:#1E40AF;">[Pool: ${escapeHtml(POOL_BADGE_LABELS[u.poolKey] || u.poolKey)}]</span>` : '';
    const ct = u.override?.confirmedAddressed ? ' <span style="display:inline-block;padding:1px 5px;background-color:#F0FDF4;border:1px solid #BBF7D0;color:#166534;font-family:Consolas,monospace;font-size:10.5px;font-weight:bold;">[COMMITTED' + (u.commitment && u.commitment.by ? ' — ' + escapeHtml(u.commitment.by) : '') + ']</span>' : '';
    const notes = [u.transferNote, (u.rawShop && u.targetShop && u.rawShop !== u.targetShop) ? `Tag updated from ${u.rawShop}` : '', u.comments, u.override?.plannerNote ? 'SHIFT NOTE: ' + u.override.plannerNote : ''].filter(Boolean).join(' | ');
    return `<tr style="background-color:${bg};color:${tc};"><td style="padding:7px 8px;border:1px solid #DADCE0;font-family:Consolas,monospace;font-weight:bold;">${escapeHtml(u.id)}</td><td style="padding:7px 8px;border:1px solid #DADCE0;font-family:Consolas,monospace;">${escapeHtml(u.locoType)}</td><td style="padding:7px 8px;border:1px solid #DADCE0;">${escapeHtml(shortTierLabel(u.tier))}</td><td style="padding:7px 8px;border:1px solid #DADCE0;font-weight:bold;">${escapeHtml(humanActionLabel(u.action))}${u.slotRank !== null ? ' (#' + u.slotRank + ')' : ''}${poolTag}${ct}</td><td style="padding:7px 8px;border:1px solid #DADCE0;">${escapeHtml(humanCategoryLabel(u.repairCategory))}${u.isLvvrDefect ? ' [LVVR]' : ''}</td><td style="padding:7px 8px;border:1px solid #DADCE0;text-align:right;font-family:Consolas,monospace;">${u.trailOnlyHours}h</td><td style="padding:7px 8px;border:1px solid #DADCE0;">${formatLrcVectorCell(u, Boolean(isSep))}</td><td style="padding:7px 8px;border:1px solid #DADCE0;">${escapeHtml(u.notification)}${notes ? '<br><span style="font-size:11px;color:#52565B;">' + escapeHtml(notes) + '</span>' : ''}</td></tr>`;
  }).join('');
}
export function isFullEmailScope(c) { return DAY_BUCKET_KEYS.every(d => Boolean(c.days[d])) && LRC_POOL_KEYS.every(s => Boolean(c.sections[s])); }
export function hasAtLeastOneDayAndSection(c) { return DAY_BUCKET_KEYS.some(d => Boolean(c.days[d])) && LRC_POOL_KEYS.some(s => Boolean(c.sections[s])); }
export function detectActivePreset(daysCfg) {
  const d0 = Boolean(daysCfg.DAY_0), d1 = Boolean(daysCfg.DAY_1), d2 = Boolean(daysCfg.DAY_2), d3 = Boolean(daysCfg.DAY_3), d4 = Boolean(daysCfg.EXT_4P);
  if (d0 && !d1 && !d2 && !d3 && !d4) return 'TODAY_0D';
  if (d0 && d1 && !d2 && !d3 && !d4) return 'TODAY_TOMORROW';
  if (d0 && d1 && d2 && d3 && !d4) return 'ACTIVE_72H';
  if (d0 && d1 && d2 && d3 && d4) return 'ALL_DAYS';
  return '';
}
export function buildLrcEligibleIndex(allUnits, wp) {
  const cmp = TriageAllocator.makeComparator(wp), byShop = {}, unassigned = [];
  for (const c of SHOP_CODES) byShop[c] = [];
  for (const u of allUnits) { if (u.targetShop === null) { if (EXCEPTION_ACTIONS.has(u.action)) unassigned.push(u); } else if (SHOP_SET.has(u.targetShop) && isLrcShopEligible(u, u.targetShop)) byShop[u.targetShop].push(u); }
  for (const c of SHOP_CODES) byShop[c].sort(cmp); unassigned.sort(cmp); return { byShop, unassigned };
}
export function buildLrcShopHtml(shopCode, stO, uO, sO, pre) {
  const st = stO, units = uO || st.plannedUnits, sm = sO || st.shopStats, cfg = st.lrcEmailConfig || StateVault.cloneDefaultLrcEmailConfig();
  if (!hasAtLeastOneDayAndSection(cfg)) return `<table style="width:100%;border-collapse:collapse;"><tr><td style="padding:20px;background-color:#F5F6F7;border:1px solid #DADCE0;text-align:center;"><strong>No sections selected</strong> — enable at least one Day and one Work-Pool Section above.</td></tr></table>`;
  const sc = st.shopConfigs[shopCode], ss = sm[shopCode] || { netService: 0, netHeavy: 0, usedService: 0, usedHeavy: 0 };
  const elig = pre || units.filter(u => isLrcShopEligible(u, shopCode)).sort(TriageAllocator.makeComparator(st.winterPriorityActive));
  const stamp = StateVault.formatLrcEmailAuditStamp(st, st.configHash || StateVault.computeConfigHash(st));
  const partialScopeBadge = !isFullEmailScope(cfg) ? ` <span style="background-color:#EFF6FF;color:#1E40AF;border:1px solid #BFDBFE;padding:1px 6px;font-size:11px;font-weight:bold;margin-left:6px;">[Filtered Email Scope]</span>` : '';
  const grid = {}; for (const d of DAY_BUCKET_KEYS) grid[d] = { SEC_A: { p: [], s: [] }, SEC_B: { p: [], s: [] }, SEC_C: { p: [], s: [] }, sepAll: [] };
  for (const u of elig) { const cell = grid[u.dayBucket]?.[u.poolKey]; if (!cell) continue; if (u.dayBucket === 'DAY_0' && isSeparatedDay0MissBackup(u)) { cell.s.push(u); if (cfg.sections[u.poolKey]) grid.DAY_0.sepAll.push(u); } else cell.p.push(u); }
  let daysHtml = '';
  for (const d of DAY_BUCKET_KEYS) {
    if (!cfg.days[d]) continue;
    const gd = grid[d], sv = cfg.sections.SEC_A ? gd.SEC_A.p.length + gd.SEC_A.s.length : 0, bv = cfg.sections.SEC_B ? gd.SEC_B.p.length + gd.SEC_B.s.length : 0, ev = cfg.sections.SEC_C ? gd.SEC_C.p.length + gd.SEC_C.s.length : 0;
    const bg = d === 'DAY_0' ? '#202124' : (d === 'EXT_4P' ? '#EEEEEE' : '#35373B'), fg = d === 'EXT_4P' ? '#202124' : '#FFFFFF';
    const poolParts = []; if (cfg.sections.SEC_A) poolParts.push(`Svc: ${sv}`); if (cfg.sections.SEC_B) poolParts.push(`Bay: ${bv}`); if (cfg.sections.SEC_C) poolParts.push(`Exc: ${ev}`);
    daysHtml += `<table style="width:100%;border-collapse:collapse;margin-top:16px;"><tr style="background-color:${bg};color:${fg};"><td style="padding:8px 10px;border:1px solid #DADCE0;border-right:none;font-weight:bold;">${escapeHtml(buildDayBannerTitle(d, st.anchorDate))} — ${sv + bv + ev} Unit(s)</td><td style="padding:8px 10px;border:1px solid #DADCE0;border-left:none;text-align:right;font-family:Consolas,monospace;font-size:11.5px;">${escapeHtml(poolParts.length ? '(' + poolParts.join(' | ') + ')' : '')}</td></tr></table>`;
    if (d === 'DAY_0' && gd.sepAll.length) daysHtml += `<table style="width:100%;border-collapse:collapse;margin:10px 0 4px;"><tr><td style="color:#1E40AF;background-color:#EFF6FF;border:1px solid #BFDBFE;padding:6px 8px;font-weight:bold;">Day 0 Separated Watch — Outbound-Assigned in Yard Now (0d) · Reaches Downstream Repair Location if Missed (${gd.sepAll.length})</td></tr></table><table style="width:100%;border-collapse:collapse;font-size:12px;">${OUTLOOK_TABLE_HEAD}${renderOutlookTableRows(gd.sepAll, false, '', true)}</table>`;
    for (const s of LRC_POOL_KEYS) {
      if (!cfg.sections[s]) continue;
      if (!gd[s].p.length) continue;   // rebuild: a section with no units is left out of the email
      const sepForS = d === 'DAY_0' ? gd[s].s.length : 0;
      const exclSuffix = sepForS > 0 ? ` (Excl. ${sepForS} Outbound w/ Backup Above)` : '';
      const h = s === 'SEC_A' ? `Section A — Service-Track Prep (${gd[s].p.length})${exclSuffix}` : (s === 'SEC_B' ? `Section B — Heavy Shop Bay (${gd[s].p.length})${exclSuffix}` : `Section C — Highlighted Exceptions (${gd[s].p.length})${exclSuffix}`);
      daysHtml += `<h4 style="margin:12px 0 6px;font-size:12.5px;color:${s === 'SEC_C' ? '#92400E' : '#202124'};">${escapeHtml(h)}</h4><table style="width:100%;border-collapse:collapse;font-size:12px;">${OUTLOOK_TABLE_HEAD}${renderOutlookTableRows(gd[s].p, s === 'SEC_C', `None scheduled for ${DAY_SHORT_LABELS[d]} in ${SECTION_SHORT_NAMES[s]}.`, false)}</table>`;
    }
  }
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:12px;color:#202124;margin-bottom:24px;"><table style="width:100%;border-collapse:collapse;"><tr><td style="background-color:#202124;color:#FFFFFF;padding:10px 12px;font-weight:bold;font-size:14px;">To: ${escapeHtml(sc.lrcMailbox)} — ${escapeHtml(sc.name)} (${shopCode}) | Day-First 48–72h Trail-Only Worklist${partialScopeBadge}</td></tr><tr><td style="background-color:#EEEEEE;padding:6px 12px;border:1px solid #DADCE0;border-top:none;font-size:11.5px;">Service Pit: <strong>${ss.usedService}/${ss.netService}</strong> | Heavy Bay: <strong>${ss.usedHeavy}/${ss.netHeavy}</strong> | LVVR: <strong>${sc.lvvrCertified ? 'YES' : 'NO'}</strong></td></tr></table>${daysHtml}<table style="width:100%;border-collapse:collapse;margin-top:12px;"><tr><td style="padding:6px 10px;background-color:#F5F6F7;border:1px solid #DADCE0;font-family:Consolas,monospace;font-size:11px;color:#52565B;">${escapeHtml(stamp)}</td></tr></table></div>`;
}
export function buildUnassignedNocExceptionsHtml(unList, stO) {
  const st = stO, cfg = st.lrcEmailConfig || StateVault.cloneDefaultLrcEmailConfig();
  if (!hasAtLeastOneDayAndSection(cfg)) return `<table style="width:100%;border-collapse:collapse;"><tr><td style="padding:20px;text-align:center;"><strong>No sections selected</strong></td></tr></table>`;
  let body = '';
  if (cfg.sections.SEC_C) for (const d of DAY_BUCKET_KEYS) { if (!cfg.days[d]) continue; const r = unList.filter(u => u.dayBucket === d); if (!r.length) continue; body += `<h4 style="margin:12px 0 6px;">${escapeHtml(buildDayBannerTitle(d, st.anchorDate))} (${r.length})</h4><table style="width:100%;border-collapse:collapse;font-size:12px;">${OUTLOOK_TABLE_HEAD}${renderOutlookTableRows(r, true, `None scheduled for ${DAY_SHORT_LABELS[d]}.`, false)}</table>`; }
  const visUn = cfg.sections.SEC_C ? unList.filter(u => cfg.days[u.dayBucket]).length : 0;
  const stamp = StateVault.formatLrcEmailAuditStamp(st, st.configHash || StateVault.computeConfigHash(st));
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:12px;"><table style="width:100%;border-collapse:collapse;"><tr><td style="background-color:#991B1B;color:#FFFFFF;padding:10px 12px;font-weight:bold;">NOC / MP NETWORK EXCEPTIONS — Unassigned (${visUn}/${unList.length})</td></tr></table>${body}<table style="width:100%;border-collapse:collapse;margin-top:12px;"><tr><td style="padding:6px 10px;background-color:#F5F6F7;border:1px solid #DADCE0;font-family:Consolas,monospace;font-size:11px;color:#52565B;">${escapeHtml(stamp)}</td></tr></table></div>`;
}
export function buildAllShopsCombinedHtml(stO, uO, sO) {
  const st = stO, units = uO || st.plannedUnits, sm = sO || st.shopStats, cfg = st.lrcEmailConfig || StateVault.cloneDefaultLrcEmailConfig();
  if (!hasAtLeastOneDayAndSection(cfg)) return `<table style="width:100%;border-collapse:collapse;"><tr><td style="padding:20px;text-align:center;"><strong>No sections selected</strong></td></tr></table>`;
  const idx = buildLrcEligibleIndex(units, st.winterPriorityActive), blocks = SHOP_CODES.map(c => buildLrcShopHtml(c, st, units, sm, idx.byShop[c]));
  if (idx.unassigned.length && cfg.sections.SEC_C) blocks.unshift(buildUnassignedNocExceptionsHtml(idx.unassigned, st));
  return blocks.join('<hr style="border:none;border-top:2px solid #DADCE0;margin:20px 0;">');
}
export function buildComplianceAuditorTableHtml(ar, sf) {
  if (!ar || !Array.isArray(ar.auditList)) return '';
  const fv = sf || 'ALL', ord = { ESCAPED: 1, IN_TRANSIT: 2, STAGED: 3, CLOSED: 4 };
  const titles = { ESCAPED: 'Section C — Escaped / Defaulter Units (0% Compliant · Missed Intercept)', STAGED: 'Section B — Staged / Captured at Target Shop (Compliant · In-Progress)', IN_TRANSIT: 'Train Not Arrived Yet — Still Inbound to the Planned Shop (Late Train · Not Counted)', CLOSED: 'Section A — Closed & Resolved in SAP-PM (100% Compliant · Back in Service)' };
  const rows = ar.auditList.filter(r => fv === 'ALL' || r.status === fv).slice().sort((a, b) => ((ord[a.status] || 9) - (ord[b.status] || 9)) || (a.id < b.id ? -1 : 1));
  if (!rows.length) return `<tr><td colspan="8" class="muted" style="text-align:center;padding:24px;">No audited units match "${escapeHtml(fv)}".</td></tr>`;
  let html = '', last = '';
  for (const r of rows) {
    if (r.status !== last) { last = r.status; const bg = r.status === 'ESCAPED' ? 'var(--red-bg)' : (r.status === 'STAGED' ? 'var(--blue-bg)' : (r.status === 'IN_TRANSIT' ? 'var(--amber-bg)' : 'var(--green-bg)')), fg = r.status === 'ESCAPED' ? 'var(--red-ink)' : (r.status === 'STAGED' ? 'var(--blue-ink)' : (r.status === 'IN_TRANSIT' ? 'var(--amber-ink)' : 'var(--green-ink)')); html += `<tr><td colspan="8" style="background:${bg};color:${fg};font-weight:700;padding:7px 10px;border-bottom:1px solid var(--border);">${escapeHtml(titles[r.status] || r.status)}</td></tr>`; }
    const bc = r.status === 'CLOSED' ? 'badge-green' : (r.status === 'STAGED' ? 'badge-blue' : (r.status === 'IN_TRANSIT' ? 'badge-amber' : 'badge-red'));
    const locHtml = r.status === 'CLOSED' ? `<span style="color:var(--green-ink);font-weight:600;">${escapeHtml(r.actualLocation)}</span>` : (r.actualTrain ? `<div><strong>${escapeHtml(r.actualLocation)}</strong></div><div class="muted" style="font-size:11.5px;">Departed on <span class="mono">${escapeHtml(r.actualTrain)}</span>${r.actualCanonDest ? ' → <strong>' + escapeHtml(formatStationDisplay(r.actualCanonDest)) + '</strong>' : ''}</div>` : `<div><strong>${escapeHtml(r.actualCanonPresent ? formatStationDisplay(r.actualCanonPresent) : r.actualLocation)}</strong></div>`);
    html += `<tr class="${r.status === 'ESCAPED' ? 'row-fra' : ''}" data-audit-unit="${escapeHtml(r.id)}"><td class="mono"><strong>${escapeHtml(r.id)}</strong></td><td class="mono">${escapeHtml(r.locoType)}</td><td>${r.plannedShop ? `<span class="badge badge-dark">${escapeHtml(r.plannedShop)}</span>` : '<span class="muted">—</span>'}</td><td><span class="badge">${escapeHtml(humanActionLabel(r.plannedAction))}</span></td><td>${escapeHtml(humanCategoryLabel(r.repairCategory))}</td><td>${locHtml}</td><td><span class="badge ${bc}">${escapeHtml(r.status)}</span></td><td>${r.prevNote ? escapeHtml(r.prevNote) : '<span class="muted">—</span>'}</td></tr>`;
  }
  return html;
}

/** rebuild: LRC email tabs. Shops in an LRC_GROUPS entry (WCT + KIR) share one tab and one email. */
export function lrcTabKeys() {
  const out = [];
  for (const c of SHOP_CODES) { const k = lrcTabKeyFor(c); if (!out.includes(k)) out.push(k); }
  return out;
}
export function lrcTabKeyFor(code) {
  const g = Object.keys(LRC_GROUPS).find(k => LRC_GROUPS[k].shops.includes(code));
  return g || code;
}
export function lrcScopeShops(key) { return LRC_GROUPS[key] ? LRC_GROUPS[key].shops.slice() : [key]; }
export function lrcGroupMailboxes(key, st) { return lrcScopeShops(key).map(c => st.shopConfigs[c].lrcMailbox).join('; '); }
export function buildLrcGroupHtml(key, st, units, sm, byShop) {
  return lrcScopeShops(key).map(c => buildLrcShopHtml(c, st, units, sm, byShop ? byShop[c] : undefined)).join('<hr style="border:none;border-top:2px solid #DADCE0;margin:20px 0;">');
}
