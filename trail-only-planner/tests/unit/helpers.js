import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IngestEngine } from '../../src/core/ingest.js';
import { Canonicalizer } from '../../src/core/canonicalize.js';
import { TriageAllocator } from '../../src/core/allocate.js';
import { StateVault } from '../../src/core/vault.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const sample = JSON.parse(readFileSync(path.join(root, 'data/sample-2026-12-02.json'), 'utf8'));
export const sampleRows = () => IngestEngine.validateSchema(IngestEngine.parseCsv(sample.csvText));
export const baseState = (over = {}) => ({ anchorDate: '2026-12-02', winterPriorityActive: true, shopConfigs: StateVault.cloneFactoryShops(), unitOverrides: {}, ...over });
/** Allocate the sample: -> { units, shopStats, byId } */
export function plan(state = baseState(), rows = sampleRows()) {
  const a = TriageAllocator.allocate(Canonicalizer.canonicalizeAndDedup(rows, state.anchorDate), state);
  return { ...a, byId: new Map(a.units.map((u) => [u.id, u])) };
}
