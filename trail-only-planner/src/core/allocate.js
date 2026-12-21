/**
 * M4 TriageAllocator: situation tiers T1..T6, planner action, pit-slot allocation per shop, day bucket,
 * 9-bucket ETA window, outbound miss-fallback and linepoint shop-truck eligibility.
 */
import { SHOP_CODES, SHOP_SET, EXCEPTION_ACTIONS, WINTER_RANK, STANDARD_RANK, LEGACY_NETWORK, NON_SHOP_OVERRIDES, ETA_OVERRIDE_OFFSET, isValidEtaOverride, isValidPoolOverride } from './constants.js';
import { nearestShopFor, provinceShopFor } from './nearestShop.js';
import { DefectClassifier } from './classify.js';

export function resolveLrcPoolKey(u) { return EXCEPTION_ACTIONS.has(u.action) ? 'SEC_C' : (u.isHeavyPool ? 'SEC_B' : 'SEC_A'); }
export function isPhysicallyAtShop(u, targetShop, shopConfigs) {
  if (!targetShop) return false;
  if (u.presDirectShop === targetShop) return true;
  return Boolean(u.presMetroHub && u.presMetroHub.baseShop === targetShop && shopConfigs && shopConfigs[targetShop] && shopConfigs[targetShop].metroTransferEnabled === true);
}
export function computeIsPresentYardCapture(u, shopConfigs) { return isPhysicallyAtShop(u, u.targetShop, shopConfigs); }
export function resolveOperationalDayBucket(u) {
  if (u.isPresentYardCapture === true || u.etaOffsetDays === null || u.etaOffsetDays <= 0) return 'DAY_0';
  if (u.etaOffsetDays === 1) return 'DAY_1';
  if (u.etaOffsetDays === 2) return 'DAY_2';
  if (u.etaOffsetDays === 3) return 'DAY_3';
  return 'EXT_4P';
}
export function resolveEtaWindowKey(u) {
  if (u.isPresentYardCapture === true) return 'AT_SHOP_NOW';
  if (!u.train) return 'IN_YARD_NON_SHOP';
  if (u.etaOffsetDays === null || u.etaOffsetDays === undefined) return 'NO_ETA';
  if (u.etaOffsetDays < 0) return 'STALE_ETA';
  if (u.etaOffsetDays === 0) return 'DAY_0';
  if (u.etaOffsetDays === 1) return 'DAY_1';
  if (u.etaOffsetDays === 2) return 'DAY_2';
  if (u.etaOffsetDays === 3) return 'DAY_3';
  return 'EXT_4P';
}
export function computeOutboundMissFallback(u, shopConfigs) {
  if (u.isPresentYardCapture === true && u.train !== null && u.canonDest !== null && u.canonDest !== u.canonPresent) {
    let candidateShop = null, isMetroHubFallback = false, metroTransferDisabled = false, disabledMetroBase = null;
    if (u.destDirectShop !== null) candidateShop = u.destDirectShop;
    else if (u.destMetroHub !== null) {
      const hubBase = u.destMetroHub.baseShop;
      if (shopConfigs[hubBase] && shopConfigs[hubBase].metroTransferEnabled === true) { candidateShop = hubBase; isMetroHubFallback = true; }
      else { metroTransferDisabled = true; disabledMetroBase = hubBase; }
    }
    const sameShopLoop = Boolean(candidateShop && candidateShop === u.targetShop);
    const lvvrCertWarning = Boolean(candidateShop && u.isLvvrDefect && shopConfigs[candidateShop] && !shopConfigs[candidateShop].lvvrCertified);
    const hasRepairDestFallback = Boolean(candidateShop !== null && !sameShopLoop && !lvvrCertWarning);
    let blockReason = null;
    if (!hasRepairDestFallback) {
      if (sameShopLoop) blockReason = `Same-Shop Metro Ramp (${candidateShop})`;
      else if (lvvrCertWarning) blockReason = `LVVR Not Certified at ${candidateShop}`;
      else if (metroTransferDisabled) blockReason = `Metro Transfer Disabled at ${disabledMetroBase}`;
    }
    return { outboundTrain: u.train, canonDest: u.canonDest, hasRepairDestFallback, fallbackShop: hasRepairDestFallback ? candidateShop : null, candidateShop, isMetroHubFallback: hasRepairDestFallback ? isMetroHubFallback : false, destEta: u.trainEta, destEtaOffsetDays: u.etaOffsetDays, lvvrCertWarning, metroTransferDisabled, sameShopLoop, blockReason };
  }
  return null;
}
export function isSeparatedDay0MissBackup(u) {
  const pinned = Boolean(u.override && (u.override.holdInYardIntercept === true || (u.override.manualShopOverride && u.override.manualShopOverride === u.presDirectShop)));
  return u.dayBucket === 'DAY_0' && u.slotAllocated === true && !EXCEPTION_ACTIONS.has(u.action) && u.outboundMissFallback !== null && u.outboundMissFallback.hasRepairDestFallback === true && !pinned;
}
export function isLrcShopEligible(u, shopCode) {
  if (u.targetShop !== shopCode) return false;
  if (u.slotAllocated === true || EXCEPTION_ACTIONS.has(u.action)) return true;
  return Boolean(!u.slotAllocated && u.windowStatus === 'EXTENDED_72H_PLUS' && u.action !== 'MONITOR_NEXT_CYCLE' && u.action !== 'HOLD_FOR_CONSIST_OR_MOBILE');
}

export const TriageAllocator = {
  classifyTier(u, cls) {
    if (u.presDirectShop !== null && (u.train === null || u.destDirectShop === u.presDirectShop)) return 'T1_AT_SHOP_STATIONARY';
    if (u.presDirectShop !== null && u.train !== null && u.destDirectShop !== u.presDirectShop && (String(u.tag || '').trim().toUpperCase() === 'YARD' || u.rawShop === u.presDirectShop || Boolean(cls && cls.isFraOverdue))) return 'T2_AT_SHOP_OUTBOUND';
    if (u.destDirectShop !== null && u.rawShop === u.destDirectShop) return 'T3A_INBOUND_SHOP_MATCHED';
    if (u.destDirectShop !== null && u.rawShop !== null && u.rawShop !== u.destDirectShop) return 'T3B_INBOUND_SHOP_MISMATCH';
    if (u.destDirectShop !== null && u.rawShop === null) return 'T3C_INBOUND_SHOP_UNTAGGED';
    if (u.train !== null && u.destMetroHub !== null && u.rawShop !== null) return 'T4A_INBOUND_METRO_TAGGED';
    if (u.train !== null && u.destMetroHub !== null && u.rawShop === null) return 'T4B_INBOUND_METRO_UNTAGGED';
    if (u.presMetroHub !== null && u.train === null) return 'T4C_AT_METRO_STATIONARY';
    if (u.train !== null && u.destDirectShop === null && u.destMetroHub === null) return 'T5_ON_TRAIN_NON_SHOP';
    return 'T6_YARD_STATIONARY_NON_SHOP';
  },
  makeComparator(winterPriorityActive) {
    const rankMap = winterPriorityActive ? WINTER_RANK : STANDARD_RANK;
    return (a, b) => {
      if (a.isFraOverdue !== b.isFraOverdue) return a.isFraOverdue ? -1 : 1;
      const aImm = a.inspDaysRemaining !== null && a.inspDaysRemaining <= 7, bImm = b.inspDaysRemaining !== null && b.inspDaysRemaining <= 7;
      if (aImm !== bImm) return aImm ? -1 : 1;
      if (aImm && bImm && a.inspDaysRemaining !== b.inspDaysRemaining) return a.inspDaysRemaining - b.inspDaysRemaining;
      if (a.isNonFraOverdue !== b.isNonFraOverdue) return a.isNonFraOverdue ? -1 : 1;
      const rA = rankMap[a.repairCategory] || 6, rB = rankMap[b.repairCategory] || 6;
      if (rA !== rB) return rA - rB;
      if (a.trailOnlyHours !== b.trailOnlyHours) return b.trailOnlyHours - a.trailOnlyHours;
      return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
    };
  },
  allocate(canonicalUnits, state) {
    const { winterPriorityActive, shopConfigs, unitOverrides } = state;
    const planned = [], shopBuckets = {}, shopStats = {};
    for (const code of SHOP_CODES) {
      const sc = shopConfigs[code];
      shopBuckets[code] = { service: [], heavy: [] };
      shopStats[code] = { netService: Math.max(0, sc.dailyServiceCap - sc.carryoverOccupied), netHeavy: Math.max(0, sc.dailyHeavyBayCap - sc.heavyCarryoverOccupied), usedService: 0, usedHeavy: 0, deferredOverflow: 0 };
    }
    for (const unit of canonicalUnits) {
      const ov = unitOverrides[unit.id] || {};
      // rebuild: a planner-set ETA window replaces the report's day offset (the report's ETA is kept as etaOffsetDaysReport)
      const base = isValidEtaOverride(ov.etaWindowOverride) ? Object.assign({}, unit, { etaOffsetDays: ETA_OVERRIDE_OFFSET[ov.etaWindowOverride], etaOverride: ov.etaWindowOverride, etaOffsetDaysReport: unit.etaOffsetDays }) : unit;
      const cls = DefectClassifier.classify(base, ov), tier = this.classifyTier(base, cls);
      const isProtectedRoute = ['LD', 'DH', 'LH', 'SS'].includes(base.status) || /\bRTE\s+TO\b/i.test(cls.combinedText);
      const poolOv = isValidPoolOverride(ov.poolOverride) ? ov.poolOverride : null;   // rebuild: planner-set Service Pit / Heavy Bay
      const isHeavyPool = poolOv ? poolOv === 'HEAVY' : (cls.repairCategory === 'HEAVY_SHOP_BAY' || cls.repairCategory === 'SCHEDULED_INSPECTION');
      let windowStatus = 'STATIONARY';
      if (base.train !== null && base.etaOffsetDays !== null) windowStatus = base.etaOffsetDays < 0 ? 'STALE_ETA' : (base.etaOffsetDays <= 3 ? 'ACTIVE_0_3D' : 'EXTENDED_72H_PLUS');
      let targetShop = null, candidateAction = null, finalAction = null, competesForSlot = false, isStationaryCapture = false;
      const manualShop = ov.manualShopOverride && SHOP_SET.has(ov.manualShopOverride) ? ov.manualShopOverride : null;
      const nonShop = NON_SHOP_OVERRIDES.includes(ov.manualShopOverride) ? ov.manualShopOverride : null;
      if (nonShop) {
        // rebuild: the planner took the unit off the shop plan (not assigned) or handed it to Motive Power
        targetShop = null; finalAction = nonShop === 'MP' ? 'REFER_TO_MOTIVE_POWER' : 'PLANNER_NOT_ASSIGNED';
      } else if (manualShop) {
        targetShop = manualShop; candidateAction = isHeavyPool ? 'STAGE_SHOP_BAY' : 'STAGE_SERVICE_TRACK';
        isStationaryCapture = isPhysicallyAtShop(base, manualShop, shopConfigs); competesForSlot = true;
      } else {
        switch (tier) {
          case 'T1_AT_SHOP_STATIONARY': targetShop = base.presDirectShop; candidateAction = 'SHOP_NOW_IN_YARD'; isStationaryCapture = true; competesForSlot = true; break;
          case 'T2_AT_SHOP_OUTBOUND':
            if (ov.holdInYardIntercept) { targetShop = base.presDirectShop; candidateAction = 'SHOP_NOW_IN_YARD'; isStationaryCapture = true; competesForSlot = true; }
            else if (isProtectedRoute) { targetShop = base.rawShop !== null ? base.validRawShop : base.presDirectShop; finalAction = 'PROTECTED_ROUTE_HOLD'; }
            else if (base.destDirectShop !== null && base.rawShop === base.destDirectShop) { targetShop = base.destDirectShop; candidateAction = 'RETARGET_TO_DEST_SHOP'; competesForSlot = true; }
            else { targetShop = base.presDirectShop; candidateAction = 'INTERCEPT_BEFORE_DEPARTURE'; isStationaryCapture = true; competesForSlot = true; }
            break;
          case 'T3A_INBOUND_SHOP_MATCHED': targetShop = base.destDirectShop; candidateAction = isHeavyPool ? 'STAGE_SHOP_BAY' : 'STAGE_SERVICE_TRACK'; competesForSlot = true; break;
          case 'T3B_INBOUND_SHOP_MISMATCH':
            if (isProtectedRoute) { targetShop = base.validRawShop; finalAction = 'PROTECTED_ROUTE_HOLD'; }
            else { targetShop = base.destDirectShop; candidateAction = 'REALIGN_SHOP_TAG_AND_STAGE'; competesForSlot = true; }
            break;
          case 'T3C_INBOUND_SHOP_UNTAGGED': targetShop = base.destDirectShop; candidateAction = 'AUTO_TAG_AND_STAGE'; competesForSlot = true; break;
          case 'T4A_INBOUND_METRO_TAGGED':
            if (isProtectedRoute) { targetShop = base.validRawShop; finalAction = 'PROTECTED_ROUTE_HOLD'; }
            else { targetShop = base.destMetroHub.baseShop; if (shopConfigs[targetShop].metroTransferEnabled) { candidateAction = 'METRO_MOBILE_OR_TRANSFER'; competesForSlot = true; } else finalAction = 'DEFER_CAPABILITY_MISMATCH'; }
            break;
          case 'T4B_INBOUND_METRO_UNTAGGED':
            targetShop = base.destMetroHub.baseShop;
            if (shopConfigs[targetShop].metroTransferEnabled) { candidateAction = 'METRO_MOBILE_OR_TRANSFER'; competesForSlot = true; } else finalAction = 'DEFER_CAPABILITY_MISMATCH';
            break;
          case 'T4C_AT_METRO_STATIONARY':
            if (isProtectedRoute && base.validRawShop) { targetShop = base.validRawShop; finalAction = 'PROTECTED_ROUTE_HOLD'; }
            else { targetShop = base.presMetroHub.baseShop; if (shopConfigs[targetShop].metroTransferEnabled) { candidateAction = 'METRO_MOBILE_OR_TRANSFER'; isStationaryCapture = true; competesForSlot = true; } else finalAction = 'DEFER_CAPABILITY_MISMATCH'; }
            break;
          case 'T5_ON_TRAIN_NON_SHOP': targetShop = base.validRawShop; finalAction = cls.isFraOverdue ? 'FLAG_FRA_COMPLIANCE_INTERCEPT' : (isProtectedRoute ? 'PROTECTED_ROUTE_HOLD' : 'MONITOR_NEXT_CYCLE'); break;
          default: targetShop = base.validRawShop; finalAction = cls.isFraOverdue ? 'FLAG_FRA_COMPLIANCE_INTERCEPT' : ((isProtectedRoute && base.validRawShop) ? 'PROTECTED_ROUTE_HOLD' : 'HOLD_FOR_CONSIST_OR_MOBILE'); break;
        }
      }
      // rebuild: a unit left with no shop is mapped to the closest repair location (no slot is taken)
      let shopBasis = null;
      if (!manualShop && !nonShop && !LEGACY_NETWORK && (tier === 'T5_ON_TRAIN_NON_SHOP' || tier === 'T6_YARD_STATIONARY_NON_SHOP')) {
        const rule = provinceShopFor(base);
        if (rule && rule.shop !== targetShop) { targetShop = rule.shop; shopBasis = rule; }
      }
      if (!targetShop && !nonShop && !LEGACY_NETWORK && state.nearestShopFallback !== false) { const n = nearestShopFor(base); if (n) { targetShop = n.shop; shopBasis = n; } }
      const resolvedAction = finalAction || candidateAction;
      const activeMetroHub = (tier === 'T4A_INBOUND_METRO_TAGGED' || tier === 'T4B_INBOUND_METRO_UNTAGGED') ? base.destMetroHub : (tier === 'T4C_AT_METRO_STATIONARY' ? base.presMetroHub : null);
      const transferNote = (activeMetroHub && targetShop === activeMetroHub.baseShop && resolvedAction !== 'PROTECTED_ROUTE_HOLD' && isHeavyPool && activeMetroHub.hasHeavyPit === false)
        ? `Transfer ${base.train ? base.canonDest : base.canonPresent} \u2192 ${targetShop} Heavy Bay` : null;
      const record = Object.assign({}, base, cls, {
        tier, isProtectedRoute, isHeavyPool, windowStatus, targetShop, action: resolvedAction,
        slotPool: isHeavyPool ? 'HEAVY_BAY' : 'SERVICE_TRACK', slotRank: null, slotAllocated: false, transferNote, override: ov,
        isPresentYardCapture: false, outboundMissFallback: null, dayBucket: 'DAY_0', etaWindowKey: 'DAY_0', lrcPool: 'SEC_A', poolKey: 'SEC_A'
      });
      if (shopBasis) record.shopBasis = shopBasis;
      if (poolOv) record.poolOverride = poolOv;
      if (competesForSlot && targetShop && SHOP_SET.has(targetShop)) {
        const sc = shopConfigs[targetShop];
        if (record.needsSapLongText) record.action = 'VERIFY_SAP_LONG_TEXT_HOLD';
        else if (record.isLvvrDefect && !sc.lvvrCertified) record.action = 'DEFER_CAPABILITY_MISMATCH';
        else if ((!isStationaryCapture || record.etaOverride) && record.etaOffsetDays !== null && record.etaOffsetDays >= 4) { record.action = candidateAction; record.slotAllocated = false; }
        else { if (isHeavyPool) shopBuckets[targetShop].heavy.push(record); else shopBuckets[targetShop].service.push(record); }
      }
      planned.push(record);
    }
    const cmp = this.makeComparator(winterPriorityActive);
    for (const code of SHOP_CODES) {
      const bucket = shopBuckets[code], stats = shopStats[code];
      bucket.service.sort(cmp);
      for (let i = 0; i < bucket.service.length; i++) { const u = bucket.service[i]; u.slotRank = i + 1; if (i < stats.netService) { u.slotAllocated = true; stats.usedService++; } else { u.action = 'DEFER_EXCEEDS_SLOT_CAP'; u.slotAllocated = false; stats.deferredOverflow++; } }
      bucket.heavy.sort(cmp);
      for (let i = 0; i < bucket.heavy.length; i++) { const u = bucket.heavy[i]; u.slotRank = i + 1; if (i < stats.netHeavy) { u.slotAllocated = true; stats.usedHeavy++; } else { u.action = 'DEFER_EXCEEDS_SLOT_CAP'; u.slotAllocated = false; stats.deferredOverflow++; } }
    }
    for (const u of planned) {
      if (computeIsPresentYardCapture(u, shopConfigs)) { u.isPresentYardCapture = true; if (u.windowStatus === 'EXTENDED_72H_PLUS') u.windowStatus = 'ACTIVE_0_3D'; } else u.isPresentYardCapture = false;
      const pool = resolveLrcPoolKey(u); u.lrcPool = pool; u.poolKey = pool;
      u.dayBucket = resolveOperationalDayBucket(u); u.etaWindowKey = resolveEtaWindowKey(u);
      if (u.etaOverride) { u.dayBucket = u.etaOverride; u.etaWindowKey = u.etaOverride; }
      u.outboundMissFallback = computeOutboundMissFallback(u, shopConfigs);
      const isLinepoint = u.tier === 'T5_ON_TRAIN_NON_SHOP' || u.tier === 'T6_YARD_STATIONARY_NON_SHOP';
      u.shopTruckEligible = Boolean(isLinepoint && !u.isHeavyPool && !u.needsSapLongText);
      u.shopTruckStation = u.shopTruckEligible ? (u.tier === 'T6_YARD_STATIONARY_NON_SHOP' ? (u.canonPresent || null) : (u.canonDest || u.canonPresent || null)) : null;
      u.shopTruckReadiness = u.shopTruckEligible ? (u.tier === 'T6_YARD_STATIONARY_NON_SHOP' ? 'STATIONARY_NOW' : 'INBOUND_LINEPOINT') : null;
    }
    return { units: planned, shopStats };
  }
};
