/**
 * M5 StateVault: the portable PlanStateBundle (.json), its FNV-1a #ConfigHash, validation of imported
 * bundles (incl. a previous shift's plan for the audit) and the audit stamps on every export.
 */
import { SHOP_CODES, SHOP_SET, FACTORY_SHOPS, DAY_BUCKET_KEYS, LRC_POOL_KEYS, EMAIL_SCOPE_DAY_TOKEN, EMAIL_SCOPE_SEC_TOKEN, isValidShopOverride, isValidEtaOverride, isValidPoolOverride } from './constants.js';
import { Canonicalizer } from './canonicalize.js';

export const StateVault = {
  cloneFactoryShops() { const out = {}; for (const k of SHOP_CODES) out[k] = Object.assign({}, FACTORY_SHOPS[k]); return out; },
  cloneDefaultLrcEmailConfig() { return { days: { DAY_0: true, DAY_1: true, DAY_2: false, DAY_3: false, EXT_4P: false }, sections: { SEC_A: true, SEC_B: true, SEC_C: true } }; },
  cloneFullLrcEmailConfig() { return { days: { DAY_0: true, DAY_1: true, DAY_2: true, DAY_3: true, EXT_4P: true }, sections: { SEC_A: true, SEC_B: true, SEC_C: true } }; },
  sortDeep(val) {
    if (Array.isArray(val)) return val.map(v => this.sortDeep(v));
    if (val !== null && typeof val === 'object') { const s = {}; for (const k of Object.keys(val).sort()) if (val[k] !== undefined) s[k] = this.sortDeep(val[k]); return s; }
    return val;
  },
  fnv1aHex(str) {
    let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return '#' + (h >>> 0).toString(16).toUpperCase().padStart(8, '0');
  },
  cleanOverrides(overrides) {
    const cleaned = {};
    for (const [id, ov] of Object.entries(overrides || {})) {
      if (!ov || typeof ov !== 'object') continue;
      const e = {};
      if (ov.confirmedAddressed === true) e.confirmedAddressed = true;
      if (ov.verifiedQuickFix === true) e.verifiedQuickFix = true;
      if (ov.manualShopOverride && isValidShopOverride(ov.manualShopOverride)) e.manualShopOverride = ov.manualShopOverride;
      else if (ov.holdInYardIntercept === true) e.holdInYardIntercept = true;
      if (isValidEtaOverride(ov.etaWindowOverride)) e.etaWindowOverride = ov.etaWindowOverride;
      if (isValidPoolOverride(ov.poolOverride)) e.poolOverride = ov.poolOverride;
      if (typeof ov.plannerNote === 'string' && ov.plannerNote.trim() !== '') e.plannerNote = ov.plannerNote.trim();
      if (Object.keys(e).length > 0) cleaned[id] = e;
    }
    return cleaned;
  },
  computeConfigHash(state) {
    return this.fnv1aHex(JSON.stringify(this.sortDeep({ anchorDate: state.anchorDate, winterPriorityActive: Boolean(state.winterPriorityActive), shopConfigs: state.shopConfigs, unitOverrides: this.cleanOverrides(state.unitOverrides) })));
  },
  serializePlannedUnitsSnapshot(plannedUnits) {
    if (!Array.isArray(plannedUnits)) return undefined;
    return plannedUnits.filter(u => u && u.slotAllocated === true).map(u => {
      const ov = {}; if (u.override?.confirmedAddressed) ov.confirmedAddressed = true; if (u.override?.plannerNote) ov.plannerNote = u.override.plannerNote;
      return { id: u.id, locoType: u.locoType, targetShop: u.targetShop, action: u.action, repairCategory: u.repairCategory, slotAllocated: true, slotPool: u.slotPool, slotRank: u.slotRank, override: Object.keys(ov).length ? ov : undefined };
    });
  },
  exportBundle(state) {
    const co = this.cleanOverrides(state.unitOverrides);
    const b = { schemaVersion: '1.0', anchorDate: state.anchorDate, winterPriorityActive: Boolean(state.winterPriorityActive), shopConfigs: this.sortDeep(state.shopConfigs), unitOverrides: this.sortDeep(co), configHash: this.computeConfigHash({ anchorDate: state.anchorDate, winterPriorityActive: state.winterPriorityActive, shopConfigs: state.shopConfigs, unitOverrides: co }) };
    if (Array.isArray(state.plannedUnits)) b.plannedUnits = this.serializePlannedUnitsSnapshot(state.plannedUnits);
    return b;
  },
  validateAndParseBundle(jsonString, asPreviousPlan, currentAnchorDate) {
    let parsed; try { parsed = JSON.parse(jsonString); } catch (e) { throw new Error('Invalid JSON syntax: ' + e.message); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid State Bundle: root must be a JSON object.');
    if (typeof parsed.anchorDate !== 'string' || Canonicalizer.parseEpochDay(parsed.anchorDate) === null) throw new Error('Invalid anchorDate.');
    if (asPreviousPlan === true) {
      if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== '1.0') throw new Error('Unsupported schemaVersion.');
      if (currentAnchorDate) { const d = Canonicalizer.computeAuditDateDelta(currentAnchorDate, parsed.anchorDate); if (!d.valid) throw new Error(`Date Inconsistency Guard: Previous (${parsed.anchorDate}) vs Current (${currentAnchorDate}) delta=${d.deltaDays}.`); }
      return {
        anchorDate: parsed.anchorDate, configHash: typeof parsed.configHash === 'string' ? parsed.configHash : null,
        winterPriorityActive: typeof parsed.winterPriorityActive === 'boolean' ? parsed.winterPriorityActive : true,
        shopConfigs: (parsed.shopConfigs && typeof parsed.shopConfigs === 'object') ? parsed.shopConfigs : null,
        unitOverrides: (parsed.unitOverrides && typeof parsed.unitOverrides === 'object') ? this.cleanOverrides(parsed.unitOverrides) : {},
        plannedUnits: (Array.isArray(parsed.plannedUnits) ? parsed.plannedUnits : []).filter(u => u && typeof u.id === 'string' && u.id.trim()).map(u => ({
          id: u.id.trim().toUpperCase(), locoType: String(u.locoType || 'HHP').trim().toUpperCase(), targetShop: u.targetShop && SHOP_SET.has(u.targetShop) ? u.targetShop : null,
          action: String(u.action || 'STAGE_SERVICE_TRACK'), repairCategory: String(u.repairCategory || 'GENERAL_MECH'), slotAllocated: Boolean(u.slotAllocated), override: (u.override && typeof u.override === 'object') ? u.override : {}
        }))
      };
    }
    if (parsed.schemaVersion !== '1.0' || typeof parsed.winterPriorityActive !== 'boolean' || !parsed.shopConfigs || typeof parsed.shopConfigs !== 'object') throw new Error('Invalid State Bundle schema.');
    const validatedShops = {};
    for (const k of Object.keys(parsed.shopConfigs)) if (!SHOP_SET.has(k)) throw new Error('Unknown ShopCode "' + k + '".');
    for (const code of SHOP_CODES) {
      const sc = parsed.shopConfigs[code];
      if (!sc || typeof sc !== 'object') { if (code === 'PRG' || code === 'WRL') { validatedShops[code] = Object.assign({}, FACTORY_SHOPS[code]); continue; } throw new Error('Missing ShopConfig "' + code + '".'); }
      for (const f of ['dailyServiceCap', 'carryoverOccupied', 'dailyHeavyBayCap', 'heavyCarryoverOccupied']) if (!Number.isInteger(sc[f]) || sc[f] < 0 || sc[f] > 999) throw new Error(`Invalid ${code}.${f}.`);
      if (typeof sc.lvvrCertified !== 'boolean' || typeof sc.metroTransferEnabled !== 'boolean') throw new Error(`Invalid boolean flags on "${code}".`);
      validatedShops[code] = { code, name: typeof sc.name === 'string' && sc.name.trim() ? sc.name.trim() : FACTORY_SHOPS[code].name, lrcMailbox: typeof sc.lrcMailbox === 'string' && sc.lrcMailbox.trim() ? sc.lrcMailbox.trim() : FACTORY_SHOPS[code].lrcMailbox, dailyServiceCap: sc.dailyServiceCap, carryoverOccupied: sc.carryoverOccupied, dailyHeavyBayCap: sc.dailyHeavyBayCap, heavyCarryoverOccupied: sc.heavyCarryoverOccupied, lvvrCertified: sc.lvvrCertified, metroTransferEnabled: sc.metroTransferEnabled };
    }
    const validatedOverrides = {};
    for (const [id, ov] of Object.entries(parsed.unitOverrides || {})) {
      if (!ov || typeof ov !== 'object' || Array.isArray(ov)) throw new Error('Invalid UnitOverride for ' + id);
      if (ov.manualShopOverride !== undefined && ov.manualShopOverride !== '' && !isValidShopOverride(ov.manualShopOverride)) throw new Error(`Invalid manualShopOverride "${ov.manualShopOverride}".`);
      if (ov.etaWindowOverride !== undefined && ov.etaWindowOverride !== '' && !isValidEtaOverride(ov.etaWindowOverride)) throw new Error(`Invalid etaWindowOverride "${ov.etaWindowOverride}".`);
      if (ov.poolOverride !== undefined && ov.poolOverride !== '' && !isValidPoolOverride(ov.poolOverride)) throw new Error(`Invalid poolOverride "${ov.poolOverride}".`);
      validatedOverrides[id.toUpperCase()] = { confirmedAddressed: Boolean(ov.confirmedAddressed), verifiedQuickFix: Boolean(ov.verifiedQuickFix), holdInYardIntercept: Boolean(ov.holdInYardIntercept), manualShopOverride: ov.manualShopOverride || undefined, etaWindowOverride: ov.etaWindowOverride || undefined, poolOverride: ov.poolOverride || undefined, plannerNote: typeof ov.plannerNote === 'string' ? ov.plannerNote : undefined };
    }
    return { anchorDate: parsed.anchorDate, winterPriorityActive: parsed.winterPriorityActive, shopConfigs: validatedShops, unitOverrides: this.cleanOverrides(validatedOverrides) };
  },
  formatAuditStamp(state, configHash) {
    let s = 0, b = 0; for (const c of SHOP_CODES) { s += state.shopConfigs[c].carryoverOccupied; b += state.shopConfigs[c].heavyCarryoverOccupied; }
    return `Anchor: ${state.anchorDate} | ConfigHash: ${configHash} | WinterPriority: ${state.winterPriorityActive ? 'ON' : 'OFF'} | Carryover Deducted: Svc=${s}, Bay=${b}`;
  },
  formatLrcEmailAuditStamp(state, configHash) {
    const base = this.formatAuditStamp(state, configHash), cfg = state.lrcEmailConfig || this.cloneDefaultLrcEmailConfig();
    const ed = DAY_BUCKET_KEYS.filter(d => Boolean(cfg.days && cfg.days[d])), es = LRC_POOL_KEYS.filter(s => Boolean(cfg.sections && cfg.sections[s]));
    if (ed.length === DAY_BUCKET_KEYS.length && es.length === LRC_POOL_KEYS.length) return `${base} | EmailScope: FULL (0d..4d+ | Sec A,B,C)`;
    return `${base} | EmailScope: PARTIAL (Days: ${ed.length ? ed.map(d => EMAIL_SCOPE_DAY_TOKEN[d]).join(',') : 'NONE'} | Sections: ${es.length ? es.map(s => EMAIL_SCOPE_SEC_TOKEN[s]).join(',') : 'NONE'})`;
  }
};
