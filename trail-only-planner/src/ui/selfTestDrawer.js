/** The Verify Rules drawer: runs the 21 self-tests against the built-in sample and lists the results. */
import { appState } from './state.js';
import { runSelfTests } from '../core/selfTests.js';
import { escapeHtml } from '../core/format.js';

export async function renderSelfTestsDrawer() {
  document.getElementById('selfTestDrawer').classList.add('open');
  const results = await runSelfTests(appState.sample), pass = results.filter(r => r.passed).length;
  document.getElementById('selfTestTitle').textContent = `Mandatory Automated Self-Test Suite — ${pass}/${results.length} PASSED`;
  document.getElementById('selfTestBody').innerHTML = results.map(r => `<tr><td class="mono"><strong>${escapeHtml(r.id)}</strong></td><td><strong>${escapeHtml(r.guardrail)}</strong></td><td>${escapeHtml(r.scenario)}</td><td class="mono" style="font-size:11px;">${escapeHtml(r.detail)}</td><td><span class="badge ${r.passed ? 'badge-green' : 'badge-red'}">${r.passed ? 'PASS' : 'FAIL'}</span></td></tr>`).join('');
}
