import { describe, it, expect } from 'vitest';
import { NoteDiffEngine } from '../../src/core/noteDiff.js';
import { IngestEngine } from '../../src/core/ingest.js';
import { nextDayCsv } from '../e2e/fixtures.mjs';

const rows = (csv) => IngestEngine.validateSchema(IngestEngine.parseCsv(csv));

describe('compare 2 reports: unique locomotives', () => {
  const d = NoteDiffEngine.compareReports(rows(nextDayCsv({ base: true })), rows(nextDayCsv()), { fileName: 'A' }, { fileName: 'B' });
  const ids = (s) => new Set(d.records.filter((r) => r.diffStatus === s).map((r) => r.id));
  it('counts each locomotive once, however many notes it has', () => {
    expect(d.newLocoCount).toBe(ids('NEW').size);
    expect(d.closedLocoCount).toBe(ids('CLOSED').size);
    expect(d.newLocoCount).toBe(2);       // CN2237 (new note) and CN9901 (new on the report)
    expect(d.newUnitsCount).toBe(1);
    expect(d.clearedUnitsCount).toBe(4);
    expect(d.closedLocoCount).toBe(5);     // 4 off the report, plus CN2237's old note
  });
  it('a locomotive with two new notes counts once', () => {
    const b = rows(nextDayCsv());
    const extra = b.find((r) => r[0] === 'CN9901').slice();
    extra[3] = 'TRAIL - HORN INOP';
    const d2 = NoteDiffEngine.compareReports(rows(nextDayCsv({ base: true })), [...b, extra]);
    expect([d2.newCount, d2.newLocoCount]).toEqual([3, 2]);
  });
});
