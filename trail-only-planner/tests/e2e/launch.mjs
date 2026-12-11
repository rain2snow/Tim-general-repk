// Browser for the e2e scripts. Playwright's bundled Chromium by default; on Windows, where it is
// usually not downloaded, the installed Microsoft Edge. E2E_CHANNEL (chrome, msedge) or
// E2E_EXECUTABLE (a Chromium binary) override.
import { chromium } from 'playwright';

export function launchOptions() {
  if (process.env.E2E_EXECUTABLE) return { executablePath: process.env.E2E_EXECUTABLE };
  const channel = process.env.E2E_CHANNEL || (process.platform === 'win32' ? 'msedge' : '');
  return channel ? { channel } : {};
}

export const launch = () => chromium.launch(launchOptions());

/** Skip the "who is planning?" dialog: save a planner name before the app loads. */
export function asPlanner(target, name = 'E2E Planner') {
  return target.addInitScript((n) => {
    try { if (!localStorage.getItem('trail-planner.planner.v1')) localStorage.setItem('trail-planner.planner.v1', JSON.stringify(n)); } catch { /* storage blocked */ }
  }, name);
}
