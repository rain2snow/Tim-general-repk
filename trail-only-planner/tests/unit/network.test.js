import { describe, it, expect } from 'vitest';
import { SHOP_CODES, LRC_GROUPS } from '../../src/core/constants.js';
import { nearestShopFor, provinceShopFor, haversineKm, describeShopBasis } from '../../src/core/nearestShop.js';
import { lrcTabKeys, lrcTabKeyFor, lrcScopeShops } from '../../src/core/lrcHtml.js';
import { plan, baseState } from './helpers.js';

describe('network additions', () => {
  it('Waterloo is the 11th shop', () => expect(SHOP_CODES).toEqual(['SYM', 'MAC', 'EDM', 'THO', 'TAS', 'WCT', 'PRO', 'MEM', 'KIR', 'PRG', 'WRL']));
  it('haversine is roughly right', () => expect(Math.round(haversineKm([43.8, -79.53], [45.49, -73.66]))).toBe(501));
  it('a train unit is mapped from its destination, a yard unit from where it sits', () => {
    expect(nearestShopFor({ train: 'X', canonDest: 'GILMAN IL', canonPresent: 'OTTO IL' })).toMatchObject({ shop: 'WCT', method: 'DEST', from: 'GILMAN IL' });
    expect(nearestShopFor({ train: null, canonPresent: 'OSHAWA ON' })).toEqual({ shop: 'MAC', method: 'PRESENT', from: 'OSHAWA ON', km: 56 });
  });
  it('an unknown station falls back to its state, then the subregion', () => {
    expect(nearestShopFor({ train: null, canonPresent: 'YETTER IA' })).toMatchObject({ shop: 'WRL', method: 'STATE', km: null });
    expect(nearestShopFor({ train: null, canonPresent: 'NOWHERE XX', subregion: 'Champlain' })).toMatchObject({ shop: 'TAS', method: 'SUBREGION' });
    expect(nearestShopFor({ train: null, canonPresent: null, subregion: '' })).toBeNull();
    expect(describeShopBasis({ method: 'STATE', from: 'YETTER IA' })).toBe('Nearest repair location by state / province (IA)');
  });
  it('the sample leaves no unit without a shop and the nearest mapping takes no slot', () => {
    const p = plan(), n = p.units.filter((u) => u.shopBasis);
    expect(n.length).toBe(38);
    expect(p.units.filter((u) => !u.targetShop).length).toBe(0);
    expect(n.some((u) => u.slotAllocated)).toBe(false);
    expect(p.byId.get('CN3258')).toMatchObject({ targetShop: 'WRL', action: 'AUTO_TAG_AND_STAGE' });
  });
  it('the fallback can be switched off', () => {
    const p = plan(baseState({ nearestShopFallback: false }));
    expect(p.units.filter((u) => u.shopBasis).map((u) => u.shopBasis.method)).toEqual(['PROVINCE', 'PROVINCE', 'PROVINCE']);
    expect(p.units.filter((u) => !u.targetShop).length).toBe(35);
  });
  it('plans Saskatchewan line points to SYM, not EDM, by tag or by distance', () => {
    const p = plan();
    expect(p.byId.get('CN3409')).toMatchObject({ rawShop: 'EDM', targetShop: 'SYM', shopBasis: { method: 'PROVINCE', from: 'HUMBOLDT SK' } });
    expect(p.byId.get('CN2237')).toMatchObject({ targetShop: 'SYM', shopBasis: { method: 'PROVINCE', from: 'NBATTLEFOSK' } });
    expect(p.units.filter((u) => /SK$/.test(u.train ? u.canonDest : u.canonPresent)).map((u) => u.targetShop)).not.toContain('EDM');
    expect(p.byId.get('CN3144')).toMatchObject({ targetShop: 'THO' });   // on a train out of Saskatchewan to Thornton: that shop
    expect(provinceShopFor({ train: 'X', canonDest: 'EDMONTON AB', canonPresent: 'SASKATOONSK' })).toBeNull();
    expect(describeShopBasis({ method: 'PROVINCE', shop: 'SYM', from: 'HUMBOLDT SK' })).toBe('SK line points are planned to SYM (province rule)');
  });
  it('a planner shop override still wins over the province rule', () => {
    const p = plan(baseState({ unitOverrides: { CN3409: { manualShopOverride: 'EDM' } } }));
    expect(p.byId.get('CN3409')).toMatchObject({ targetShop: 'EDM' });
    expect(p.byId.get('CN3409').shopBasis).toBeUndefined();
  });
  it('WCT + KIR share one LRC tab where Woodcrest was', () => {
    expect(LRC_GROUPS.CHI.shops).toEqual(['WCT', 'KIR']);
    expect(lrcTabKeys()).toEqual(['SYM', 'MAC', 'EDM', 'THO', 'TAS', 'CHI', 'PRO', 'MEM', 'PRG', 'WRL']);
    expect(lrcTabKeyFor('KIR')).toBe('CHI');
    expect(lrcScopeShops('CHI')).toEqual(['WCT', 'KIR']);
    expect(lrcScopeShops('SYM')).toEqual(['SYM']);
  });
});

describe('manual shop override: not assigned and Motive Power', () => {
  const p = plan(baseState({ unitOverrides: { CN8852: { manualShopOverride: 'NONE' }, CN3066: { manualShopOverride: 'MP', confirmedAddressed: true } } }));
  it('not assigned leaves the unit with no shop and no nearest mapping', () => {
    expect(p.byId.get('CN8852')).toMatchObject({ targetShop: null, action: 'PLANNER_NOT_ASSIGNED', slotAllocated: false });
    expect(p.byId.get('CN8852').shopBasis).toBeUndefined();
  });
  it('Motive Power takes the unit off the shop plan and onto the NOC / MP exceptions', async () => {
    const { buildLrcEligibleIndex } = await import('../../src/core/lrcHtml.js');
    expect(p.byId.get('CN3066')).toMatchObject({ targetShop: null, action: 'REFER_TO_MOTIVE_POWER', slotAllocated: false });
    expect(buildLrcEligibleIndex(p.units, true).unassigned.map((u) => u.id)).toContain('CN3066');
  });
  it('both are valid in a bundle and in shared ops, and logged in words', async () => {
    const { StateVault } = await import('../../src/core/vault.js');
    const { opError, describeOverride } = await import('../../src/core/shared.js');
    const st = baseState({ unitOverrides: { CN3066: { manualShopOverride: 'MP' } } });
    expect(StateVault.validateAndParseBundle(JSON.stringify(StateVault.exportBundle(st))).unitOverrides.CN3066.manualShopOverride).toBe('MP');
    expect(opError({ coll: 'overrides', key: 'CN1', value: { manualShopOverride: 'NONE' } })).toBe('');
    expect(opError({ coll: 'overrides', key: 'CN1', value: { manualShopOverride: 'XYZ' } })).toMatch(/Invalid/);
    expect(describeOverride('CN1', {}, { manualShopOverride: 'MP' })[0].text).toBe('Handed CN1 to Motive Power');
    expect(describeOverride('CN1', {}, { manualShopOverride: 'NONE' })[0].text).toBe('Set CN1 to not assigned (no shop)');
  });
});
