/** The portable modal: state bundle (.json) export / import, previous-plan audit import, and CSV previews. */
import { appState } from './state.js';
import { StateVault } from '../core/vault.js';
import { buildPlannedCsvString, buildComplianceAuditCsvString, buildShopInstructionsCsvString, buildShopTruckCsvString, buildCompareDiffCsvString } from '../core/exports.js';
import { buildAccountabilityCsv, buildCommitCheckCsv } from './accountabilityView.js';
import { recomputeAll, switchMainView } from './app.js';

export function triggerBlobDownload(fn, content, mime) { try { const u = URL.createObjectURL(new Blob([content], { type: mime })), a = document.createElement('a'); a.href = u; a.download = fn; document.body.appendChild(a); a.click(); document.body.removeChild(a); setTimeout(() => URL.revokeObjectURL(u), 1000); } catch (_e) {} }
export function openPortableModal(mode) {
  appState.modalMode = mode;
  const m = document.getElementById('portableModal'), t = document.getElementById('portableModalTitle'), s = document.getElementById('portableModalSub'), ta = document.getElementById('portableTextarea'), ic = document.getElementById('jsonImportControls'), ab = document.getElementById('applyJsonTextBtn');
  document.getElementById('modalInlineMsg').classList.remove('visible');
  if (mode === 'json') { const b = StateVault.exportBundle(appState); t.textContent = `Portable FNV-1a State Bundle (${b.configHash})`; s.textContent = 'Copy, download, or paste a JSON bundle.'; ta.readOnly = false; ta.value = JSON.stringify(b, null, 2); ic.style.display = 'flex'; ab.textContent = 'Validate & Apply JSON'; }
  else if (mode === 'prev_json') { t.textContent = 'Audit Previous Shift Plan (.json)'; s.textContent = 'Paste or load yesterday’s PlanStateBundle (.json).'; ta.readOnly = false; ta.value = appState.previousPlan ? JSON.stringify(appState.previousPlan, null, 2) : ''; ic.style.display = 'flex'; ab.textContent = 'Validate & Audit Previous Plan'; }
  else { ic.style.display = 'none'; ta.readOnly = true; if (mode === 'audit_csv') { t.textContent = 'Shift Compliance Audit CSV'; ta.value = buildComplianceAuditCsvString(appState); } else if (mode === 'shop_csv') { const b = buildShopInstructionsCsvString(appState, appState.selectedLrcShop); t.textContent = `Shop Instructions CSV (${b.scope})`; ta.value = b.csv; } else if (mode === 'shoptruck_csv') { const b = buildShopTruckCsvString(appState); t.textContent = `Linepoint Shop Truck CSV (${b.count})`; ta.value = b.csv; } else if (mode === 'accountability_csv') { t.textContent = 'Commitment Accountability CSV'; ta.value = buildAccountabilityCsv(); } else if (mode === 'check_csv') { t.textContent = 'Next-Day Commitment Check CSV'; ta.value = buildCommitCheckCsv(); } else if (mode === 'compare_csv') { const b = buildCompareDiffCsvString(appState); t.textContent = `2-File Note Diff CSV (${b.count})`; ta.value = b.csv; } else { t.textContent = `Full Planned Worklist CSV (${appState.configHash})`; ta.value = buildPlannedCsvString(appState); } }
  m.classList.add('open');
}
export function applyJsonFromModal(txt) {
  const msg = document.getElementById('modalInlineMsg'); msg.classList.remove('visible');
  try {
    if (appState.modalMode === 'prev_json') { appState.previousPlan = StateVault.validateAndParseBundle(txt, true, appState.anchorDate); appState.complianceStatusFilter = 'ALL'; recomputeAll(); document.getElementById('portableModal').classList.remove('open'); switchMainView('compliance'); }
    else { const n = StateVault.validateAndParseBundle(txt); appState.anchorDate = n.anchorDate; appState.winterPriorityActive = n.winterPriorityActive; appState.shopConfigs = n.shopConfigs; appState.unitOverrides = n.unitOverrides; recomputeAll(); document.getElementById('portableModal').classList.remove('open'); }
  } catch (err) { msg.textContent = err.message || String(err); msg.classList.add('visible'); }
}
