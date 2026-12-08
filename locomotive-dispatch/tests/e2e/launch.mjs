// Browser for the e2e scripts. Playwright's bundled Chromium by default; on Windows, where it is
// usually not downloaded, the installed Microsoft Edge. Override with E2E_CHANNEL (e.g. chrome, msedge).
export function launchOptions() {
  const channel = process.env.E2E_CHANNEL || (process.platform === 'win32' ? 'msedge' : '');
  return channel ? { channel } : {};
}

/** Skip the start-shift gate: open a shift for `by` before the app loads (again after one is ended). */
export function onShift(target, by = 'E2E dispatcher') {
  return target.addInitScript((b) => {
    try { if (!localStorage.getItem('cn-dispatch.shift.v1')) localStorage.setItem('cn-dispatch.shift.v1', JSON.stringify({ by: b, start: '2026-01-01T00:00:00.000Z' })); } catch { /* storage blocked */ }
  }, by);
}
