/**
 * localStorage: the shift plan (so a reload keeps the report, commitments and caps), the planner's
 * name, the accountability log and, on the hosted site, the last synced server state.
 * Every read and write tolerates blocked or full storage.
 */
const PLAN_KEY = 'trail-planner.plan.v1';
const NAME_KEY = 'trail-planner.planner.v1';
const LOG_KEY = 'trail-planner.activity.v1';
const BASE_KEY = 'trail-planner.sync-base.v1';
const OUTBOX_KEY = 'trail-planner.outbox.v1';
export const LOG_MAX = 5000;

const read = (k, fallback) => { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

/** The saved plan fields, or null. */
export function loadPlan() {
  const p = read(PLAN_KEY, null);
  return p && typeof p === 'object' && Array.isArray(p.rawRows) ? p : null;
}
export function savePlan(st) {
  write(PLAN_KEY, {
    fileName: st.fileName, rawRows: st.rawRows, anchorDate: st.anchorDate, winterPriorityActive: st.winterPriorityActive,
    shopConfigs: st.shopConfigs, unitOverrides: st.unitOverrides, previousPlan: st.previousPlan, lrcEmailConfig: st.lrcEmailConfig,
    commitmentChecks: st.commitmentChecks, previousReport: st.previousReport, shopCalls: st.shopCalls,
  });
}

export const loadName = () => { const n = read(NAME_KEY, ''); return typeof n === 'string' ? n : ''; };
export const saveName = (n) => write(NAME_KEY, n);

export const loadLog = () => { const l = read(LOG_KEY, []); return Array.isArray(l) ? l : []; };
export const saveLog = (l) => write(LOG_KEY, l.length > LOG_MAX ? l.slice(l.length - LOG_MAX) : l);

export const loadBase = () => { const b = read(BASE_KEY, null); return b && b.state ? b : null; };
export const saveBase = (b) => write(BASE_KEY, b);

export const loadOutbox = () => { const o = read(OUTBOX_KEY, []); return Array.isArray(o) ? o : []; };
export const saveOutbox = (o) => write(OUTBOX_KEY, o);
