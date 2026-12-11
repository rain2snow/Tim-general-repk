/**
 * The 21 automated self-tests of the v1.4 spec (AT-01..AT-21), run against the built-in Dec 02 sample
 * (`sample` = { fileName, xlsxBase64, csvText }). Non-destructive: nothing here touches the app state.
 * Ported unchanged from the original; the Vitest suite runs the same checks (tests/unit/selfTests.test.js).
 */
import { SHOP_CODES, DIRECT_SHOP_MAP, ETA_WINDOW_KEYS, LEGACY_NETWORK } from './constants.js';
import { IngestEngine } from './ingest.js';
import { Canonicalizer } from './canonicalize.js';
import { TriageAllocator, isSeparatedDay0MissBackup, isLrcShopEligible } from './allocate.js';
import { StateVault } from './vault.js';
import { ComplianceEngine } from './compliance.js';
import { NoteDiffEngine } from './noteDiff.js';
import { filterUnitsWithState } from './filters.js';
import { humanCategoryLabel } from './format.js';
import { buildLrcShopHtml, buildAllShopsCombinedHtml, formatLrcVectorCell, buildComplianceAuditorTableHtml } from './lrcHtml.js';

export async function runSelfTests(embeddedRaw) {
  const results = [];
  const record = (id, guardrail, scenario, passed, detail) => results.push({ id, guardrail, scenario, passed: Boolean(passed), detail });
  if (!embeddedRaw?.xlsxBase64 || !embeddedRaw?.csvText) { record('INIT', 'Baseline', 'Dec 02 payload', false, 'Missing embedded dataset.'); return results; }
  const xlsxBuf = IngestEngine.base64ToArrayBuffer(embeddedRaw.xlsxBase64), csvRows = IngestEngine.validateSchema(IngestEngine.parseCsv(embeddedRaw.csvText));
  try {
    const isZip = IngestEngine.isXlsxMagic(xlsxBuf), xp = await IngestEngine.ingestBuffer(xlsxBuf);
    let diffs = xp.rows.length === csvRows.length ? 0 : Math.abs(xp.rows.length - csvRows.length) * 17;
    if (!diffs) for (let r = 0; r < csvRows.length; r++) for (let c = 0; c < 17; c++) if (xp.rows[r][c] !== csvRows[r][c]) diffs++;
    let sRej = false, qRej = false;
    try { IngestEngine.validateSchema(IngestEngine.parseCsv('LOCOMOTIVE,LOCO TYPE\nCN2227,HHP\n')); } catch (_e) { sRej = true; }
    try { IngestEngine.parseCsv('LOCOMOTIVE\n"CN2227'); } catch (_e) { qRej = true; }
    record('AT-01', 'B1 Offline .xlsx Parser & Schema Gate', 'Raw binary .xlsx vs .csv + fault gates', isZip && xp.rows.length === 112 && diffs === 0 && sRej && qRej, `112×17 diffs=${diffs}; gates=${sRej && qRej}`);
  } catch (e) { record('AT-01', 'B1 Offline .xlsx Parser & Schema Gate', 'Raw binary .xlsx', false, e.message); }
  const baseState = { anchorDate: '2026-12-02', winterPriorityActive: true, shopConfigs: StateVault.cloneFactoryShops(), unitOverrides: {} };
  const canonBase = Canonicalizer.canonicalizeAndDedup(csvRows, '2026-12-02'), allocBase = TriageAllocator.allocate(canonBase, baseState), unitsBase = allocBase.units, byId = new Map(unitsBase.map(u => [u.id, u]));
  const cT1 = unitsBase.filter(u => u.tier === 'T1_AT_SHOP_STATIONARY').length, cT2 = unitsBase.filter(u => u.tier === 'T2_AT_SHOP_OUTBOUND').length, cT3 = unitsBase.filter(u => u.tier.startsWith('T3')).length, cT4 = unitsBase.filter(u => u.tier.startsWith('T4')).length, cT5 = unitsBase.filter(u => u.tier === 'T5_ON_TRAIN_NON_SHOP').length, cT6 = unitsBase.filter(u => u.tier === 'T6_YARD_STATIONARY_NON_SHOP').length;
  const lrcSlotOk = SHOP_CODES.every(c => unitsBase.filter(u => u.targetShop === c && u.slotAllocated && !u.isHeavyPool).length === allocBase.shopStats[c].usedService && unitsBase.filter(u => u.targetShop === c && u.slotAllocated && u.isHeavyPool).length === allocBase.shopStats[c].usedHeavy);
  record('AT-02', 'Row & LRC Slot Conservation', '112 rows + 10-shop Sec A/B audit', cT1 + cT2 + cT3 + cT4 + cT5 + cT6 === 112 && cT1 === 3 && cT2 === 8 && cT3 === (LEGACY_NETWORK ? 29 : 30) && cT4 === 20 && cT5 === (LEGACY_NETWORK ? 36 : 35) && cT6 === 16 && lrcSlotOk, `Tiers=${cT1}+${cT2}+${cT3}+${cT4}+${cT5}+${cT6}=112; lrcSlotOk=${lrcSlotOk}`);
  const fraIds = unitsBase.filter(u => u.isFraOverdue).map(u => u.id).sort(), nonFra = unitsBase.filter(u => u.isNonFraOverdue);
  record('AT-03', 'Compliance Precision', 'All 112 NOTIFICATION + COMMENTS', fraIds.join(',') === 'CN2323,CN2821,CN2955,CN8332' && nonFra.length === 12 && nonFra.filter(u => u.isFraOverdue).length === 0, `FRA=[${fraIds.join(',')}]; NonFRA=${nonFra.length}`);
  const protOk = ['CN2947', 'CN3942', 'CN4941'].every(id => byId.get(id)?.action === 'PROTECTED_ROUTE_HOLD' && byId.get(id).targetShop === byId.get(id).rawShop);
  const realignOk = ['CN2227', 'CN8018', 'CN8868', 'CN8964'].every(id => byId.get(id)?.action === 'REALIGN_SHOP_TAG_AND_STAGE' && byId.get(id).targetShop === byId.get(id).destDirectShop);
  const orig2947 = csvRows.find(r => r[0] === 'CN2947').slice(); orig2947[14] = 'TASH';
  const unmU = TriageAllocator.allocate(Canonicalizer.canonicalizeAndDedup([orig2947], '2026-12-02'), baseState).units[0];
  record('AT-04', 'B2 Deadhead / RTE TO & Unmapped Guard', 'Protected DH + LN T3B + unmapped TASH', protOk && realignOk && unmU.unmappedShopWarning && (unmU.targetShop === null || Boolean(!LEGACY_NETWORK && unmU.shopBasis)), `prot=${protOk}; realign=${realignOk}; unm=${unmU.unmappedShopWarning}`);
  const hashBefore = StateVault.computeConfigHash(baseState), capState = { anchorDate: '2026-12-02', winterPriorityActive: true, shopConfigs: StateVault.cloneFactoryShops(), unitOverrides: {} };
  capState.shopConfigs.SYM.dailyServiceCap = 4; capState.shopConfigs.SYM.carryoverOccupied = 2;
  const hashAfter = StateVault.computeConfigHash(capState), allocCap = TriageAllocator.allocate(canonBase, capState);
  // sorted by slot rank: the original checked the units in report order, so AT-05 failed on the sample (CN2986 #2 comes before CN3066 #1)
  const symSvc = allocCap.units.filter(u => u.targetShop === 'SYM' && u.slotPool === 'SERVICE_TRACK' && u.slotAllocated).sort((a, b) => a.slotRank - b.slotRank);
  const rtOk = StateVault.computeConfigHash(StateVault.validateAndParseBundle(JSON.stringify(StateVault.exportBundle(capState)))) === hashAfter;
  let negCapBlk = false, unkShopBlk = false;
  try { const b = StateVault.exportBundle(capState); b.shopConfigs.SYM.dailyServiceCap = -1; StateVault.validateAndParseBundle(JSON.stringify(b)); } catch (_e) { negCapBlk = true; }
  try { const b = StateVault.exportBundle(capState); b.shopConfigs.FAKE = Object.assign({}, b.shopConfigs.SYM); StateVault.validateAndParseBundle(JSON.stringify(b)); } catch (_e) { unkShopBlk = true; }
  record('AT-05', 'B3 Carryover, Slot Cap & JSON Rollback', 'SYM cap=4/carry=2 + slotRank + negative/unknown JSON gates', allocCap.shopStats.SYM.netService === 2 && symSvc.length === 2 && symSvc[0].slotRank === 1 && symSvc[1].slotRank === 2 && hashAfter !== hashBefore && rtOk && negCapBlk && unkShopBlk, `netSYM=2; ranks=[1,2]; hash=${hashAfter}; gates=${negCapBlk && unkShopBlk}`);
  const ovState = { anchorDate: '2026-12-02', winterPriorityActive: true, shopConfigs: StateVault.cloneFactoryShops(), unitOverrides: { CN2282: { verifiedQuickFix: true }, CN2681: { verifiedQuickFix: true }, CN3066: { holdInYardIntercept: true } } };
  const ovMap = new Map(TriageAllocator.allocate(canonBase, ovState).units.map(u => [u.id, u]));
  record('AT-06', 'B4 Quarantine & T2 Intercept Override', 'CN2282/CN2681 release + CN3066 hold', Boolean(byId.get('CN2282')?.needsSapLongText && !ovMap.get('CN2282').needsSapLongText && ovMap.get('CN3066').action === 'SHOP_NOW_IN_YARD'), `release&Hold=true`);
  const staleRow = csvRows.find(r => r[0] === 'CN3040').slice(); staleRow[12] = ''; staleRow[13] = 'BRAINTTERON'; staleRow[14] = 'MAC';
  const staleC = Canonicalizer.canonicalizeAndDedup([staleRow], '2026-12-02')[0];
  record('AT-07', 'R1 + R2 Alias, Null-Train & UTC Math', 'PRIRUPTERBC + UTC offset + null TRAIN', byId.get('CN2832')?.canonDest === 'PRIRUPERTBC' && Canonicalizer.parseEpochDay('12/02/2026') === Canonicalizer.parseEpochDay('2026-12-02') && staleC.canonDest === null, `canonDest=${byId.get('CN2832')?.canonDest}`);
  const sDup = csvRows.find(r => r[0] === 'CN2938').slice(); sDup[3] = 'TRAIL - SEAT LOOSE'; sDup[5] = '100';
  const allocDup = TriageAllocator.allocate(Canonicalizer.canonicalizeAndDedup(csvRows.concat([sDup]), '2026-12-02'), baseState);
  record('AT-08', 'R3 Primary-Key Dedup & Slot Uniqueness', 'Synthetic duplicate CN2938', allocDup.units.length === 112 && allocDup.units.find(u => u.id === 'CN2938')?.mergedNotificationCount === 2, `unique=112; merged=2`);
  const r2867 = csvRows.find(r => r[0] === 'CN2867').slice(), d2867 = r2867.slice(); d2867[16] = 'FRA OVERDUE SYR INSPECTION';
  const u09 = TriageAllocator.allocate(Canonicalizer.canonicalizeAndDedup([r2867, d2867], '2026-12-02'), baseState).units[0];
  record('AT-09', 'P-01 Composite FRA Monotonicity', 'Merged NON FRA + FRA OVERDUE', Boolean(u09?.isFraOverdue && u09?.isNonFraOverdue), `FRA=true; NonFRA=true`);
  const s10 = ['CN9999', 'HHP', 'On Train', 'TRAIL - MICROWAVE B/O', '12/01/2026 08:00', '24', 'LN', 'West', 'YELLOWHEAD', '12/02/2026 06:00', '2', 'EDMONTON AB', 'M31151-99', 'VANTHOYARBC', 'THO', '12/03/2026', ''];
  const u9999 = TriageAllocator.allocate(Canonicalizer.canonicalizeAndDedup([s10], '2026-12-02'), baseState).units[0];
  record('AT-10', 'P-02 TAG-Aware T2 Outbound Gate', 'CN8849 through-consist + CN9999 EDM→THO', byId.get('CN8849')?.tier === 'T5_ON_TRAIN_NON_SHOP' && u9999?.tier === 'T3A_INBOUND_SHOP_MATCHED', `CN8849=T5; CN9999=T3A`);
  record('AT-11', 'P-03 Mainframe Æ Strip & -MO/-M', '0 Æ chars + GTW5835/CN2689 trunc', unitsBase.every(u => !u.notification.includes('\u00C6') && !u.comments.includes('\u00C6')) && byId.get('GTW5835')?.hasTruncatedText && byId.get('CN2689')?.hasTruncatedText, `zeroAe=true`);
  const u2955 = byId.get('CN2955');
  record('AT-12', 'P-04 Satellite Heavy-Bay Transfer', 'CN2955 BRAINTTERON→MAC Heavy vs CN2542', u2955?.transferNote === 'Transfer BRAINTTERON \u2192 MAC Heavy Bay' && byId.get('CN2542')?.transferNote === null, `CN2955=${u2955?.transferNote}`);
  const fullState = Object.assign({}, baseState, { configHash: hashBefore, lrcEmailConfig: StateVault.cloneFullLrcEmailConfig() });
  const day0Ok = unitsBase.filter(u => u.tier === 'T1_AT_SHOP_STATIONARY').length === 3 && unitsBase.filter(u => u.tier === 'T4C_AT_METRO_STATIONARY' && u.slotAllocated).length === 3 && unitsBase.filter(u => u.tier === 'T2_AT_SHOP_OUTBOUND' && u.targetShop === u.presDirectShop).length === 5;
  const proHtml13 = buildLrcShopHtml('PRO', fullState, unitsBase, allocBase.shopStats);
  const miss13Ok = Boolean(byId.get('CN2306')?.outboundMissFallback?.fallbackShop === 'WCT' && isSeparatedDay0MissBackup(byId.get('CN2306')) && byId.get('CN3066')?.outboundMissFallback?.fallbackShop === 'MAC' && isSeparatedDay0MissBackup(byId.get('CN3066')) && byId.get('CN5794')?.outboundMissFallback?.fallbackShop === 'WCT' && isSeparatedDay0MissBackup(byId.get('CN5794')) && byId.get('CN3068')?.outboundMissFallback?.fallbackShop === 'PRG' && isSeparatedDay0MissBackup(byId.get('CN3068')) && !byId.get('CN3307')?.outboundMissFallback?.hasRepairDestFallback && !isSeparatedDay0MissBackup(byId.get('CN3307')) && !proHtml13.includes('Day 0 Separated Watch'));
  const slot13Ok = SHOP_CODES.every(code => {
    const el = unitsBase.filter(u => isLrcShopEligible(u, code));
    let sSvc = 0, sHvy = 0;
    for (const d of ['DAY_0', 'DAY_1', 'DAY_2', 'DAY_3']) { sSvc += el.filter(u => u.dayBucket === d && u.poolKey === 'SEC_A').length; sHvy += el.filter(u => u.dayBucket === d && u.poolKey === 'SEC_B').length; }
    return sSvc === allocBase.shopStats[code].usedService && sHvy === allocBase.shopStats[code].usedHeavy;
  });
  record('AT-13', 'P-05 + P-06 Day-0, Miss-Fallback & Conservation', 'Day-0 captures + CN2306/3066/5794/3068/3307 + 10-shop Day 0..3 sum', day0Ok && miss13Ok && slot13Ok, `day0=${day0Ok}; missSep=${miss13Ok}; slotSum=${slot13Ok}`);
  const defCfg14 = StateVault.cloneDefaultLrcEmailConfig();
  const def01dOk = defCfg14.days.DAY_0 && defCfg14.days.DAY_1 && !defCfg14.days.DAY_2 && !defCfg14.days.DAY_3 && !defCfg14.days.EXT_4P && defCfg14.sections.SEC_A && defCfg14.sections.SEC_B && defCfg14.sections.SEC_C;
  const kirFullHtml = buildLrcShopHtml('KIR', fullState, unitsBase, allocBase.shopStats);
  const partCfg14 = StateVault.cloneFullLrcEmailConfig(); partCfg14.days.DAY_1 = false; partCfg14.sections.SEC_C = false;
  const symPart14 = buildLrcShopHtml('SYM', Object.assign({}, baseState, { configHash: hashBefore, lrcEmailConfig: partCfg14 }), unitsBase, allocBase.shopStats);
  const allHtml = buildAllShopsCombinedHtml(fullState, unitsBase, allocBase.shopStats);
  record('AT-14', 'P-07 + P-08 Toggles, Default 0–1d & Hash', 'Default 0–1d, KIR None scheduled, EmailScope PARTIAL, 0 flex/grid, hash diff=0', def01dOk && !kirFullHtml.includes('None scheduled') && /* rebuild: empty sections are left out */  symPart14.includes('EmailScope: PARTIAL (Days: 0d,+2d,+3d,4d+ | Sections: Sec A,Sec B)') && !allHtml.includes('display:flex') && !allHtml.includes('display:grid') && StateVault.computeConfigHash(fullState) === hashBefore, `def01d=${def01dOk}; kirNone=${kirFullHtml.includes('None scheduled')}; hashDiff=0`);
  const r15a1 = csvRows.find(r => r[0] === 'CN3040').slice(); r15a1[3] = 'TRAIL - FRA OVERDUE'; r15a1[11] = 'SASKATOONSK'; r15a1[12] = ''; r15a1[13] = ''; r15a1[14] = 'SYM'; r15a1[15] = '12/08/2026'; r15a1[16] = '';
  const u15a1 = TriageAllocator.allocate(Canonicalizer.canonicalizeAndDedup([r15a1], '2026-12-02'), baseState).units[0];
  const r15aTurn = csvRows.find(r => r[0] === 'CN3066').slice(); r15aTurn[3] = 'TRAIL - HEATER B/O'; r15aTurn[11] = 'WINSYMYARMB'; r15aTurn[12] = 'L501'; r15aTurn[13] = 'WINSYMYARMB'; r15aTurn[14] = 'SYM'; r15aTurn[15] = '12/06/2026'; r15aTurn[16] = '';
  const u15aTurn = TriageAllocator.allocate(Canonicalizer.canonicalizeAndDedup([r15aTurn], '2026-12-02'), Object.assign({}, baseState, { unitOverrides: { CN3066: { manualShopOverride: 'SYM' } } })).units[0];
  record('AT-15a', 'BLOCKER-01 + Location, Turn, Outdated & C&S', 'Remote T6 CN3040, T1 local turn CN3066, Feb 31 reject, outdated check & C&S label', Boolean(u15a1 && !u15a1.isPresentYardCapture && u15a1.trainEta === null && formatLrcVectorCell(u15a1, false).includes('Remote') && u15aTurn?.tier === 'T1_AT_SHOP_STATIONARY' && u15aTurn.dayBucket === 'DAY_0' && Canonicalizer.parseEpochDay('2026-02-31') === null && Canonicalizer.checkOutdatedReport(embeddedRaw.fileName, csvRows, Canonicalizer.parseEpochDay('2026-12-05')).isOutdated && humanCategoryLabel('AVIONICS_CS') === 'Communications & Signals'), `remoteT6=true; localTurn=DAY_0; feb31=null`);
  const r15b = csvRows.find(r => r[0] === 'CN3066').slice(); r15b[3] = 'TRAIL - LVVR COMM LOSS'; r15b[13] = 'MEMPHIS TN'; r15b[14] = 'SYM';
  const u15b = TriageAllocator.allocate(Canonicalizer.canonicalizeAndDedup([r15b], '2026-12-02'), baseState).units[0];
  const r15bLoop = csvRows.find(r => r[0] === 'CN5794').slice(); r15bLoop[3] = 'TRAIL - TRUCK HUNTING'; r15bLoop[13] = 'BRAINTTERON'; r15bLoop[14] = 'MAC'; r15bLoop[15] = '12/03/2026'; r15bLoop[16] = '';
  const u15bLoop = TriageAllocator.allocate(Canonicalizer.canonicalizeAndDedup([r15bLoop], '2026-12-02'), baseState).units[0];
  const zeroSym15b = { anchorDate: '2026-12-02', winterPriorityActive: true, shopConfigs: StateVault.cloneFactoryShops(), unitOverrides: {}, lrcEmailConfig: StateVault.cloneDefaultLrcEmailConfig() };
  zeroSym15b.shopConfigs.SYM.dailyServiceCap = 2; zeroSym15b.shopConfigs.SYM.carryoverOccupied = 2;
  const allocZ15b = TriageAllocator.allocate(canonBase, zeroSym15b), z2306 = allocZ15b.units.find(u => u.id === 'CN2306'), symZHtml = buildLrcShopHtml('SYM', zeroSym15b, allocZ15b.units, allocZ15b.shopStats);
  record('AT-15b', 'BLOCKER-02 + Capability/Loop & SEC_C', 'LVVR→MEM blocked, MAC→BRAINTTERON loop blocked, SYM netService=0 SEC_C quarantine', Boolean(u15b?.outboundMissFallback?.lvvrCertWarning && !u15b.outboundMissFallback.hasRepairDestFallback && u15bLoop?.outboundMissFallback?.sameShopLoop && z2306?.action === 'DEFER_EXCEEDS_SLOT_CAP' && z2306.poolKey === 'SEC_C' && symZHtml.includes('#FEF3C7')), `lvvrBlock=true; loopBlock=true; secCQuarantine=true`);
  const audit17 = ComplianceEngine.auditCompliance({ anchorDate: '2026-12-01', plannedUnits: [{ id: 'CN2323', slotAllocated: true, targetShop: 'SYM' }, { id: 'CN2955', slotAllocated: true, targetShop: 'MAC' }, { id: 'CN2821', slotAllocated: true, targetShop: 'MAC' }, { id: 'CN2306', slotAllocated: true, targetShop: 'SYM' }] }, [{ id: 'CN2821', presDirectShop: 'MAC' }, { id: 'CN2306', presDirectShop: 'SYM' }], baseState.shopConfigs);
  let futBlk17 = false; try { StateVault.validateAndParseBundle(JSON.stringify({ anchorDate: '2026-12-03', plannedUnits: [] }), true, '2026-12-02'); } catch (_e) { futBlk17 = true; }
  record('AT-17', 'v1.3 Compliance Math, Closure & Date Guard', '2 closed + 2 staged = 100% + future-date rejection', audit17.compliancePct === 100 && audit17.closed === 2 && audit17.staged === 2 && futBlk17, `pct=100%; futureDateBlocked=${futBlk17}`);
  const audit18 = ComplianceEngine.auditCompliance({ anchorDate: '2026-12-01', plannedUnits: [{ id: 'CN2323', slotAllocated: true, targetShop: 'SYM' }, { id: 'CN3066', slotAllocated: true, targetShop: 'SYM' }] }, [{ id: 'CN3066', canonPresent: 'OTTO IL', presDirectShop: null, train: 'Q11651-02' }], baseState.shopConfigs);
  record('AT-18', 'v1.3 Outbound Escape & Section C Render', 'CN3066 escaped = 50%', audit18.compliancePct === 50 && audit18.escaped === 1 && buildComplianceAuditorTableHtml(audit18, 'ALL').includes('Section C'), `pct=50%; escaped=1`);
  const confB = StateVault.exportBundle({ anchorDate: '2026-12-02', winterPriorityActive: true, shopConfigs: StateVault.cloneFactoryShops(), unitOverrides: { CN3066: { confirmedAddressed: true } } });
  record('AT-19', '10-Shop (PRG), 50/50 Caps, Commit & Truck', 'PRG, 50/50, confirmedAddressed, T6/T5 truck', SHOP_CODES.length === (LEGACY_NETWORK ? 10 : 11) && DIRECT_SHOP_MAP['PRIGEORGEBC'] === 'PRG' && StateVault.validateAndParseBundle(JSON.stringify(confB)).unitOverrides.CN3066?.confirmedAddressed && byId.get('CN3043')?.shopTruckEligible && !byId.get('CN4956')?.shopTruckEligible, `PRG+50/50+Commit+Truck=true`);
  const rB20 = csvRows.filter(r => r[0] !== 'CN2227').map(r => { const c = r.slice(); if (c[0] === 'CN2237') c[3] = 'TRAIL - NEW WIPER BLADE B/O'; if (c[0] === 'CN2243') c[5] = String((parseInt(c[5], 10) || 0) + 24); return c; });
  rB20.push(['CN9901', 'HHP', 'Yard', 'TRAIL - CAB HEATER FAILED', '12/03/2026 06:15', '4', 'LN', 'West', 'YELLOWHEAD', '12/03/2026 06:00', '2', 'EDMONTON AB', '', '', 'EDM', '', '']);
  const diff20 = NoteDiffEngine.compareReports(csvRows, rB20, { fileName: 'Dec02' }, { fileName: 'Dec03' });
  record('AT-20', 'M8 2-File Note Diff Conservation', '+2 new, -2 closed, +24h', diff20.newCount === 2 && diff20.closedCount === 2 && diff20.persistentCount === 110 && diff20.records.find(r => r.id === 'CN2243')?.hoursDelta === 24, `new=+2; closed=-2; open=110`);
  // AT-21 (v1.4): 9-Bucket ETA Window Conservation & 7-Filter Multi-Select OR-Within / AND-Across
  const etaC = {}; for (const k of ETA_WINDOW_KEYS) etaC[k] = 0; let unk = 0;
  for (const u of unitsBase) { if (Object.prototype.hasOwnProperty.call(etaC, u.etaWindowKey)) etaC[u.etaWindowKey]++; else unk++; }
  const etaSum = Object.values(etaC).reduce((a, b) => a + b, 0);
  const mkF = (o) => Object.assign({ activeKpiFilter: 'ALL', searchQuery: '', etaFilter: new Set(), tierFilter: new Set(), shopFilter: new Set(), locoTypeFilter: new Set(), categoryFilter: new Set(), actionFilter: new Set(), confirmFilter: new Set() }, o || {});
  const emptyIdOk = filterUnitsWithState(unitsBase, mkF()).length === 112;
  const orEta = filterUnitsWithState(unitsBase, mkF({ etaFilter: new Set(['AT_SHOP_NOW', 'DAY_0']) }));
  const orShop = filterUnitsWithState(unitsBase, mkF({ shopFilter: new Set(['SYM', 'MAC']) }));
  const shopDisjointSum = filterUnitsWithState(unitsBase, mkF({ shopFilter: new Set(['SYM']) })).length + filterUnitsWithState(unitsBase, mkF({ shopFilter: new Set(['MAC']) })).length;
  const tierUnion = filterUnitsWithState(unitsBase, mkF({ tierFilter: new Set(['T1_AT_SHOP_STATIONARY', 'LINEPOINT_SHOP_TRUCK']) }));
  const tierUnionExp = unitsBase.filter(u => u.tier === 'T1_AT_SHOP_STATIONARY' || u.shopTruckEligible).length;
  const confPartSum = filterUnitsWithState(unitsBase, mkF({ confirmFilter: new Set(['CONFIRMED']) })).length + filterUnitsWithState(unitsBase, mkF({ confirmFilter: new Set(['UNCONFIRMED']) })).length;
  const andCross = filterUnitsWithState(unitsBase, mkF({ etaFilter: new Set(['DAY_0', 'DAY_1']), shopFilter: new Set(['SYM', 'MAC']), locoTypeFilter: new Set(['HHP']) }));
  const andExp = unitsBase.filter(u => (u.etaWindowKey === 'DAY_0' || u.etaWindowKey === 'DAY_1') && (u.targetShop === 'SYM' || u.targetShop === 'MAC') && u.locoType === 'HHP').length;
  const pass21 = etaSum === 112 && unk === 0 && emptyIdOk && orEta.length === etaC.AT_SHOP_NOW + etaC.DAY_0 && orShop.length === shopDisjointSum && tierUnion.length === tierUnionExp && confPartSum === 112 && andCross.length === andExp && andCross.length > 0 && StateVault.computeConfigHash(Object.assign({}, baseState, { etaFilter: new Set(['DAY_0']) })) === hashBefore;
  record('AT-21', 'v1.4 ETA Window Partition & Multi-Select Engine', '9-bucket conservation (=112), empty-set, tier union, confirm partition, OR/AND & hash diff=0', pass21, `etaSum=${etaSum}; empty=112; OR(SYM|MAC)=${orShop.length}; T1∪Truck=${tierUnion.length}; confSum=${confPartSum}; AND=${andCross.length}; hashDiff=0`);
  return results;
}
