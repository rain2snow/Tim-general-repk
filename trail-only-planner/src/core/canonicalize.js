/**
 * M2 Canonicalizer: station aliases, strict UTC dates, outdated-report detection and the
 * primary-key dedup of raw LMS rows into one record per locomotive.
 */
import { ALIAS_MAP, MONTH_INDEX, SHOP_SET, DIRECT_SHOP_MAP, METRO_HUB_MAP } from './constants.js';

export const Canonicalizer = {
  cleanText(raw) { return String(raw || '').replace(/\u00C6[-\s]*/g, '').trim(); },
  normStation(raw) { if (!raw) return null; const c = String(raw).trim().toUpperCase().replace(/\s+/g, ' '); return !c ? null : (Object.prototype.hasOwnProperty.call(ALIAS_MAP, c) ? ALIAS_MAP[c] : c); },
  parseAnchorFromFilename(fn) { if (!fn) return null; const m = String(fn).match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\s+(\d{4})/i); return m ? `${m[3]}-${MONTH_INDEX[m[1].toUpperCase()]}-${String(parseInt(m[2], 10)).padStart(2, '0')}` : null; },
  parseEpochDay(dateStr) {
    if (!dateStr) return null; const s = String(dateStr).trim(); if (!s) return null; let y, m, d;
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    if (iso) { y = parseInt(iso[1], 10); m = parseInt(iso[2], 10); d = parseInt(iso[3], 10); }
    else { const us = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (!us) return null; m = parseInt(us[1], 10); d = parseInt(us[2], 10); y = parseInt(us[3], 10); }
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const utcMs = Date.UTC(y, m - 1, d), chk = new Date(utcMs);
    if (chk.getUTCFullYear() !== y || (chk.getUTCMonth() + 1) !== m || chk.getUTCDate() !== d) return null;
    return Math.floor(utcMs / 86400000);
  },
  computeAuditDateDelta(curr, prev) {
    const c = this.parseEpochDay(curr), p = this.parseEpochDay(prev);
    if (c === null || p === null) return { valid: false, deltaDays: null, status: 'INVALID_DATE' };
    const d = c - p; return d === 1 ? { valid: true, deltaDays: 1, status: 'CONTIGUOUS' } : (d > 1 ? { valid: true, deltaDays: d, status: 'MULTI_DAY_GAP' } : { valid: false, deltaDays: d, status: 'NON_POSITIVE_DELTA' });
  },
  getBrowserTodayEpochDay() { const n = new Date(); return Math.floor(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate()) / 86400000); },
  formatEpochDayIso(ed) { const d = new Date(ed * 86400000); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`; },
  checkOutdatedReport(fileName, rawRows, todayOverride) {
    const todayEpoch = (todayOverride !== undefined && todayOverride !== null) ? todayOverride : this.getBrowserTodayEpochDay();
    const fromName = this.parseAnchorFromFilename(fileName);
    let fileEpoch = fromName ? this.parseEpochDay(fromName) : null, source = 'filename';
    if (fileEpoch === null && Array.isArray(rawRows)) { source = 'row_timestamps'; for (const r of rawRows) { const ed = this.parseEpochDay(r && r[9]); if (ed !== null && (fileEpoch === null || ed > fileEpoch)) fileEpoch = ed; } }
    const isOutdated = fileEpoch !== null && fileEpoch < todayEpoch;
    return { isOutdated, daysOld: isOutdated ? (todayEpoch - fileEpoch) : 0, fileDateIso: fileEpoch !== null ? this.formatEpochDayIso(fileEpoch) : null, todayIso: this.formatEpochDayIso(todayEpoch), source };
  },
  canonicalizeAndDedup(rawRows, anchorDateStr) {
    const anchorEpochDay = this.parseEpochDay(anchorDateStr); if (anchorEpochDay === null) throw new Error('Invalid Anchor Date.');
    const groups = new Map();
    for (const r of rawRows) { const id = String(r[0] || '').trim().toUpperCase(); if (!id) continue; if (!groups.has(id)) groups.set(id, []); groups.get(id).push(r); }
    const units = [];
    for (const [id, rows] of groups.entries()) {
      const first = rows[0], notifSet = [], commentSet = [];
      let maxTrailHours = 0, minEtaEpoch = null, chosenEtaStr = '', rawShop = '', rawTrain = '', rawDest = '', rawPres = first[11] || '';
      for (const r of rows) {
        const n = this.cleanText(r[3]); if (n && !notifSet.includes(n)) notifSet.push(n);
        const c = this.cleanText(r[16]); if (c && !commentSet.includes(c)) commentSet.push(c);
        const th = parseInt(String(r[5] || '0').trim(), 10); if (Number.isFinite(th) && th > maxTrailHours) maxTrailHours = th;
        const etaS = String(r[15] || '').trim(), ed = this.parseEpochDay(etaS);
        if (ed !== null && (minEtaEpoch === null || ed < minEtaEpoch)) { minEtaEpoch = ed; chosenEtaStr = etaS; }
        if (!rawShop && String(r[14] || '').trim()) rawShop = String(r[14]).trim().toUpperCase();
        if (!rawTrain && String(r[12] || '').trim()) rawTrain = String(r[12]).trim().toUpperCase();
        if (!rawDest && String(r[13] || '').trim()) rawDest = String(r[13]);
        if (!rawPres && String(r[11] || '').trim()) rawPres = String(r[11]);
      }
      const canonPresent = this.normStation(rawPres), canonDest = rawTrain ? this.normStation(rawDest) : null;
      const effectiveEtaEpoch = rawTrain ? minEtaEpoch : null, effectiveEtaStr = rawTrain ? (chosenEtaStr || null) : null;
      const shopVal = rawShop || null, validRawShop = shopVal && SHOP_SET.has(shopVal) ? shopVal : null;
      units.push({
        id, locoType: String(first[1] || '').trim().toUpperCase(), tag: String(first[2] || '').trim(),
        notification: notifSet.join(' // '), notifDate: String(first[4] || '').trim(), trailOnlyHours: maxTrailHours,
        status: String(first[6] || '').trim().toUpperCase(), region: String(first[7] || '').trim(), subregion: String(first[8] || '').trim(),
        dateAtPresent: String(first[9] || '').trim(), hoursAtPresent: parseInt(String(first[10] || '0').trim(), 10) || 0,
        rawPresent: String(rawPres || ''), canonPresent, train: rawTrain || null, rawDest: String(rawDest || ''), canonDest,
        rawShop: shopVal, validRawShop, unmappedShopWarning: Boolean(shopVal && !SHOP_SET.has(shopVal)),
        trainEta: effectiveEtaStr, etaEpochDay: effectiveEtaEpoch, etaOffsetDays: effectiveEtaEpoch !== null ? (effectiveEtaEpoch - anchorEpochDay) : null,
        comments: commentSet.join(' // '), mergedNotificationCount: rows.length,
        presDirectShop: canonPresent && DIRECT_SHOP_MAP[canonPresent] ? DIRECT_SHOP_MAP[canonPresent] : null,
        destDirectShop: canonDest && DIRECT_SHOP_MAP[canonDest] ? DIRECT_SHOP_MAP[canonDest] : null,
        presMetroHub: canonPresent && METRO_HUB_MAP[canonPresent] ? METRO_HUB_MAP[canonPresent] : null,
        destMetroHub: canonDest && METRO_HUB_MAP[canonDest] ? METRO_HUB_MAP[canonDest] : null
      });
    }
    return units;
  }
};
