/**
 * Accountability (View 6): who committed to address which locomotive, when, and whether it has been
 * addressed since; which priority units nobody owns yet; and a per-planner summary.
 * Pure: reads the planned units, the overrides and the accountability log (core/shared.js).
 */
import { commitmentIndex } from './shared.js';
import { isPhysicallyAtShop } from './allocate.js';
import { csvEscape, humanActionLabel, humanCategoryLabel, formatStationDisplay } from './format.js';

export const COMMIT_STATUS_LABELS = {
  CLEARED: 'Cleared from report (addressed)',
  AT_SHOP: 'At target shop',
  OPEN: 'Open, not at shop yet',
};

/** Priority units that need an owner: FRA overdue, or holding a pit slot today / tomorrow. */
export const isPriorityUnit = (u) => Boolean(u.isFraOverdue || (u.slotAllocated && (u.dayBucket === 'DAY_0' || u.dayBucket === 'DAY_1')));

const hoursSince = (iso, now) => {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? Math.max(0, Math.round((now - t) / 36e5)) : null;
};

/**
 * -> { commitments, unowned, people, counts }
 * commitments: [{ id, by, at, ageHours, status, unit (or null when cleared), note }], open first, oldest first
 * unowned:     priority units with no commitment, FRA overdue first, then by trail-only hours
 * people:      [{ by, open, atShop, cleared, total }] by total, then name
 */
export function buildAccountability({ units, overrides, log, shopConfigs, now = Date.now() }) {
  const byId = new Map((units || []).map((u) => [u.id, u]));
  const idx = commitmentIndex(log);
  const commitments = [];
  for (const [id, ov] of Object.entries(overrides || {})) {
    if (!ov || ov.confirmedAddressed !== true) continue;
    const u = byId.get(id) || null, meta = idx.get(id) || null;
    const status = !u ? 'CLEARED' : (isPhysicallyAtShop(u, u.targetShop, shopConfigs) ? 'AT_SHOP' : 'OPEN');
    commitments.push({ id, by: meta ? meta.by : null, at: meta ? meta.at : null, ageHours: meta ? hoursSince(meta.at, now) : null, status, unit: u, note: ov.plannerNote || '' });
  }
  const rank = { OPEN: 0, AT_SHOP: 1, CLEARED: 2 };
  commitments.sort((a, b) => (rank[a.status] - rank[b.status]) || String(a.at || '').localeCompare(String(b.at || '')) || (a.id < b.id ? -1 : 1));

  const unowned = (units || []).filter((u) => isPriorityUnit(u) && !(u.override && u.override.confirmedAddressed === true))
    .sort((a, b) => (Number(b.isFraOverdue) - Number(a.isFraOverdue)) || (b.trailOnlyHours - a.trailOnlyHours) || (a.id < b.id ? -1 : 1));

  const per = new Map();
  for (const c of commitments) {
    const k = c.by || 'Not recorded';
    if (!per.has(k)) per.set(k, { by: k, open: 0, atShop: 0, cleared: 0, total: 0 });
    const p = per.get(k);
    p.total++;
    if (c.status === 'OPEN') p.open++; else if (c.status === 'AT_SHOP') p.atShop++; else p.cleared++;
  }
  const people = [...per.values()].sort((a, b) => (b.total - a.total) || a.by.localeCompare(b.by));

  const counts = {
    committed: commitments.length,
    open: commitments.filter((c) => c.status === 'OPEN').length,
    atShop: commitments.filter((c) => c.status === 'AT_SHOP').length,
    cleared: commitments.filter((c) => c.status === 'CLEARED').length,
    unowned: unowned.length,
    unownedFra: unowned.filter((u) => u.isFraOverdue).length,
  };
  return { commitments, unowned, people, counts };
}

/** Accountability CSV: every commitment in force, with owner, age and today's status, plus the unowned priority units. */
export function buildAccountabilityCsvString(acc, stamp) {
  const lines = ['UNIT_ID,COMMITTED_BY,COMMITTED_AT,AGE_HOURS,STATUS,TARGET_SHOP,PLAN_ACTION,WORK_TYPE,CURRENT_LOCATION,TRAIN,TRAIL_ONLY_HOURS,FRA_OVERDUE,PLANNER_NOTE'];
  for (const c of acc.commitments) {
    const u = c.unit;
    lines.push([c.id, c.by || '', c.at || '', c.ageHours ?? '', COMMIT_STATUS_LABELS[c.status], u ? (u.targetShop || '') : '', u ? humanActionLabel(u.action) : '', u ? humanCategoryLabel(u.repairCategory) : '', u ? formatStationDisplay(u.canonPresent) : '', u ? (u.train || '') : '', u ? u.trailOnlyHours : '', u ? Boolean(u.isFraOverdue) : '', c.note].map(csvEscape).join(','));
  }
  for (const u of acc.unowned) {
    lines.push([u.id, '', '', '', 'NO OWNER (priority unit not committed)', u.targetShop || '', humanActionLabel(u.action), humanCategoryLabel(u.repairCategory), formatStationDisplay(u.canonPresent), u.train || '', u.trailOnlyHours, Boolean(u.isFraOverdue), (u.override && u.override.plannerNote) || ''].map(csvEscape).join(','));
  }
  lines.push(csvEscape(`# Commitment Accountability | ${acc.counts.committed} committed (open ${acc.counts.open}, at shop ${acc.counts.atShop}, cleared ${acc.counts.cleared}) | ${acc.counts.unowned} priority unit(s) without an owner | ${stamp}`));
  return lines.join('\n');
}
