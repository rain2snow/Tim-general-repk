import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build` emits dist/index.html: one self-contained file (JS, CSS and the Dec 02 sample
// inlined), like the original single-file planner, so it opens from disk or can be emailed.
export default defineConfig({
  plugins: [viteSingleFile()],
  build: { target: 'es2020', chunkSizeWarningLimit: 4000 },
  // ETA offsets and dates are computed in UTC; pin it so the tests give the same answer on any machine.
  test: { include: ['tests/unit/**/*.test.js'], environment: 'node', env: { TZ: 'UTC' } },
});
