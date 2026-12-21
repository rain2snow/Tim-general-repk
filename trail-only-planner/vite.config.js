import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// Build stamp: every build (each Cloudflare push) gets a new version number, v1.5.<build>. The build
// number is the git commit count; on a shallow clone (no full history) it falls back to the UTC build
// time (YYMMDDHHmm), which also only goes up. The commit and build time show in the tooltip.
const git = (cmd) => { try { return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (_e) { return ''; } };
const builtAt = new Date();
const stamp = builtAt.toISOString().replace(/[-:T]/g, '').slice(2, 12);
const shallow = git('rev-parse --is-shallow-repository') !== 'false';
const count = shallow ? '' : git('rev-list --count HEAD');
const sha = (process.env.CF_PAGES_COMMIT_SHA || git('rev-parse HEAD') || '').slice(0, 7);
const version = `1.5.${count || stamp}`;
const title = `Build ${version}${sha ? ' · commit ' + sha : ''} · built ${builtAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const buildStamp = {
  name: 'build-stamp',
  // dist/version.json: what an open page compares itself against to offer a reload (ui/updateCheck.js)
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: `v${version}`, sha, builtAt: builtAt.toISOString() }) }); },
  transformIndexHtml: (html) => html.replace('<span id="appVersion" style="font-weight:400;opacity:0.75;">v1.4</span>', `<span id="appVersion" style="font-weight:400;opacity:0.75;" title="${title}">v${version}</span>`),
};

// `npm run build` emits dist/index.html: one self-contained file (JS, CSS and the Dec 02 sample
// inlined), like the original single-file planner, so it opens from disk or can be emailed.
export default defineConfig({
  plugins: [buildStamp, viteSingleFile()],
  build: { target: 'es2020', chunkSizeWarningLimit: 4000 },
  // ETA offsets and dates are computed in UTC; pin it so the tests give the same answer on any machine.
  test: { include: ['tests/unit/**/*.test.js'], environment: 'node', env: { TZ: 'UTC' } },
});
