// The 21 automated self-tests of the v1.4 spec, run in Node against the built-in Dec 02 sample.
import { describe, it, expect } from 'vitest';
import { runSelfTests } from '../../src/core/selfTests.js';
import { sample } from './helpers.js';

const results = await runSelfTests(sample);

describe('v1.4 self-test suite (AT-01..AT-21)', () => {
  it('runs all 21', () => expect(results.map((r) => r.id)).toEqual(['AT-01', 'AT-02', 'AT-03', 'AT-04', 'AT-05', 'AT-06', 'AT-07', 'AT-08', 'AT-09', 'AT-10', 'AT-11', 'AT-12', 'AT-13', 'AT-14', 'AT-15a', 'AT-15b', 'AT-17', 'AT-18', 'AT-19', 'AT-20', 'AT-21']));
  for (const r of results) it(`${r.id} ${r.guardrail}`, () => expect(r.passed, r.detail).toBe(true));
});
