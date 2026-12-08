import { describe, it, expect } from 'vitest';
import { getLocalizedSeo } from '../localizedSeo';

describe('getLocalizedSeo', () => {
  it('matches ES/AF paths with or without trailing slash', () => {
    expect(getLocalizedSeo('es', '/es/')?.title).toContain('Invernaderos');
    expect(getLocalizedSeo('es', '/es/irrigation/drip-systems/')?.title).toContain('Riego por Goteo');
    expect(getLocalizedSeo('af', '/af/irrigation/controllers')?.title).toContain('Rain Bird');
  });
  it('maps English root pages and leaves French and unmapped pages alone', () => {
    expect(getLocalizedSeo('fr', '/fr/irrigation/')).toBeUndefined();
    expect(getLocalizedSeo('en', '/irrigation/drip-systems/')?.title).toContain('Drip Irrigation');
    expect(getLocalizedSeo('en', '/')?.title).toContain('Greenhouses');
    expect(getLocalizedSeo('es', '/es/privacy/')).toBeUndefined();
  });
});

import { HREFLANG_REGIONS } from '../geoTargets';
describe('HREFLANG_REGIONS', () => {
  it('targets the intended primary market per language', () => {
    expect(HREFLANG_REGIONS.fr[0]).toBe('fr-CI');
    expect(HREFLANG_REGIONS.af).toContain('af-ZA');
    expect(HREFLANG_REGIONS.es).toContain('es-ES');
    expect(HREFLANG_REGIONS.en).toEqual(expect.arrayContaining(['en-US', 'en-GB']));
  });
  it('uses valid hreflang codes only', () => {
    const all = Object.values(HREFLANG_REGIONS).flat();
    for (const h of all) expect(h).toMatch(/^[a-z]{2}-([A-Z]{2}|419)$/);
    expect(new Set(all).size).toBe(all.length);
  });
});
