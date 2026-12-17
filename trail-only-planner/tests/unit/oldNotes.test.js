import { describe, it, expect } from 'vitest';
import { plan, baseState } from './helpers.js';
import { isOldNote, filterUnitsWithState } from '../../src/core/filters.js';

describe('Old Defect Notes card', () => {
  it('counts notes older than X days (30 by default)', () => {
    const units = plan().units;
    expect(isOldNote({ trailOnlyHours: 721 }, 30)).toBe(true);
    expect(isOldNote({ trailOnlyHours: 720 }, 30)).toBe(false);
    expect(isOldNote({ trailOnlyHours: 721 }, undefined)).toBe(true);
    const n30 = units.filter((u) => isOldNote(u, 30)).length, n90 = units.filter((u) => isOldNote(u, 90)).length;
    expect(n30).toBeGreaterThan(n90);
    expect(n90).toBeGreaterThan(0);
    const st = { ...baseState(), activeKpiFilter: 'OLD_NOTES', oldNoteDays: 90, searchQuery: '' };
    expect(filterUnitsWithState(units, st).length).toBe(n90);
  });
});
