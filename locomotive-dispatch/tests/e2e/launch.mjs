// Browser for the e2e scripts. Playwright's bundled Chromium by default; on Windows, where it is
// usually not downloaded, the installed Microsoft Edge. Override with E2E_CHANNEL (e.g. chrome, msedge).
export function launchOptions() {
  const channel = process.env.E2E_CHANNEL || (process.platform === 'win32' ? 'msedge' : '');
  return channel ? { channel } : {};
}
