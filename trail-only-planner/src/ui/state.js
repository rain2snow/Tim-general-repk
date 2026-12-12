/**
 * The single app state shared by every view (the same shape as the original planner's appState),
 * plus `sample` (the built-in Dec 02 report) and the accountability fields added by the rebuild:
 * `log` (accountability entries) and `commitments` (unit -> { by, at }).
 */
import { StateVault } from '../core/vault.js';

export const appState = {
  sample: null,
  fileName: 'Trail Only Preformatted Report-Dec 02 2026-1243.xlsx',
  rawRows: [], anchorDate: '2026-12-02', winterPriorityActive: true, shopConfigs: StateVault.cloneFactoryShops(), unitOverrides: {},
  lrcEmailConfig: StateVault.cloneDefaultLrcEmailConfig(), configHash: '#00000000', plannedUnits: [], shopStats: {}, lastRecomputeMs: 0,
  outdatedStatus: { isOutdated: false, daysOld: 0, fileDateIso: null, todayIso: null, source: 'filename' }, outdatedDismissed: false,
  previousPlan: null, complianceAuditResult: null, auditDateDelta: null, complianceStatusFilter: 'ALL',
  compareFileA: null, compareFileB: null, noteDiffResult: null, compareFilterStatus: 'CHANGES', compareSearchQuery: '',
  activeView: 'explorer', activeKpiFilter: 'ALL', searchQuery: '',
  etaFilter: new Set(), tierFilter: new Set(), shopFilter: new Set(), locoTypeFilter: new Set(), categoryFilter: new Set(), actionFilter: new Set(), confirmFilter: new Set(),
  openMsDropdown: null, shopTruckReadinessFilter: 'ALL', shopTruckRegionFilter: 'ALL',
  sortKey: 'tier', sortAsc: true, selectedUnitId: null, selectedLrcShop: 'SYM', modalMode: 'json',
  // added by the rebuild
  log: [], commitments: new Map(), accountabilityPerson: 'ALL', accountabilityLogQuery: '',
  commitmentChecks: {}, pendingCommitSnapshot: null, accountabilityCheck: 'LATEST',
  previousReport: null, compareManual: false,
  oldNoteDays: (() => { try { const v = Number(localStorage.getItem('trail-planner.old-note-days.v1')); return Number.isInteger(v) && v > 0 ? v : 30; } catch { return 30; } })(),   // rebuild: Old Defect Notes card, per browser
  shopCalls: {}, callKey: null,   // rebuild: shop calls per report date and the call on screen   // the report replaced by a later day's one; Compare defaults to it vs today's
};
