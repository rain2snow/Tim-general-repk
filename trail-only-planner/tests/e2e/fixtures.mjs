/** Test reports built from the built-in Dec 02 sample: the sample as CSV, and a synthetic Dec 03 next-day report. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { IngestEngine } from '../../src/core/ingest.js';
import { csvEscape } from '../../src/core/format.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const sample = JSON.parse(readFileSync(path.join(root, 'data/sample-2026-12-02.json'), 'utf8'));

const toCsv = (rows) => rows.map((r) => r.map(csvEscape).join(',')).join('\r\n') + '\r\n';

/**
 * The Dec 02 sample (base: true), or a next-day report: 4 units repaired and gone, every note 24 h
 * older, CN3066 departed on a road train, CN2237 with a new note, CN9901 new on the report.
 */
export function nextDayCsv({ base = false } = {}) {
  const rows = IngestEngine.parseCsv(sample.csvText);
  if (base) return toCsv(rows);
  const [header, ...data] = rows;
  const gone = new Set(['CN2323', 'CN2821', 'CN2986', 'CN8308']);
  const out = data.filter((r) => !gone.has(r[0])).map((r) => {
    const c = r.slice();
    c[5] = String((parseInt(c[5], 10) || 0) + 24);
    if (c[0] === 'CN3066') { c[11] = 'OTTO IL'; c[12] = 'Q11651-02'; c[13] = 'MEMPHIS TN'; c[15] = '12/05/2026'; }
    if (c[0] === 'CN2237') c[3] = 'TRAIL - NEW WIPER BLADE B/O';
    return c;
  });
  out.push(['CN9901', 'HHP', 'Yard', 'TRAIL - CAB HEATER FAILED', '12/03/2026 06:15', '4', 'LN', 'West', 'YELLOWHEAD', '12/03/2026 06:00', '2', 'EDMONTON AB', '', '', 'EDM', '', '']);
  return toCsv([header, ...out]);
}
