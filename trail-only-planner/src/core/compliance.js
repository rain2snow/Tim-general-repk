/** M7 ComplianceEngine: score yesterday's allocated units as CLOSED / STAGED / ESCAPED against today's report. */
import { isPhysicallyAtShop } from './allocate.js';

export const ComplianceEngine = {
  auditCompliance(previousPlan, currentUnits, shopConfigs) {
    if (!previousPlan || !Array.isArray(previousPlan.plannedUnits)) return { compliancePct: 0, closed: 0, staged: 0, escaped: 0, totalAllocated: 0, resolutionRate: 0, captureRate: 0, escapeRate: 0, auditList: [], auditRecords: [] };
    const currentMap = new Map(currentUnits.map(u => [u.id, u]));
    let closed = 0, staged = 0, escaped = 0; const auditList = [];
    const prevAllocated = previousPlan.plannedUnits.filter(u => u && u.slotAllocated === true);
    for (const prev of prevAllocated) {
      const curr = currentMap.get(prev.id);
      let status = 'ESCAPED', actualLocation = 'BACK IN SERVICE (Cleared in SAP-PM)', actualTrain = null;
      if (!curr) { status = 'CLOSED'; closed++; }
      else {
        actualTrain = curr.train || null;
        actualLocation = curr.canonPresent ? `${curr.canonPresent}${curr.hoursAtPresent !== undefined ? ' (' + curr.hoursAtPresent + 'h)' : ''}` : 'Present Location Unknown';
        if (isPhysicallyAtShop(curr, prev.targetShop, shopConfigs)) { status = 'STAGED'; staged++; } else { status = 'ESCAPED'; escaped++; }
      }
      auditList.push({ id: prev.id, locoType: prev.locoType || '—', plannedShop: prev.targetShop || null, plannedAction: prev.action || '—', repairCategory: prev.repairCategory || 'GENERAL_MECH', actualLocation, actualCanonPresent: curr ? (curr.canonPresent || null) : null, actualCanonDest: curr ? (curr.canonDest || null) : null, actualTrain, status, prevNote: (prev.override && prev.override.plannerNote) || '' });
    }
    const t = prevAllocated.length;
    return { compliancePct: t ? Math.round(((closed + staged) / t) * 100) : 100, closed, staged, escaped, totalAllocated: t, resolutionRate: t ? Math.round((closed / t) * 100) : 0, captureRate: t ? Math.round((staged / t) * 100) : 0, escapeRate: t ? Math.round((escaped / t) * 100) : 0, auditList, auditRecords: auditList };
  }
};
