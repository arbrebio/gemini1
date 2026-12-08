import { describe, it, expect } from 'vitest';
import { getLocalizedSeo } from '../localizedSeo';

describe('getLocalizedSeo', () => {
  it('matches ES/AF paths with or without trailing slash', () => {
    expect(getLocalizedSeo('es', '/es/')?.title).toContain('Invernaderos');
    expect(getLocalizedSeo('es', '/es/irrigation/drip-systems/')?.title).toContain('Riego por Goteo');
    expect(getLocalizedSeo('af', '/af/irrigation/controllers')?.title).toContain('Rain Bird');
  });
  it('leaves other languages and unmapped pages alone', () => {
    expect(getLocalizedSeo('fr', '/fr/irrigation/')).toBeUndefined();
    expect(getLocalizedSeo('en', '/irrigation/')).toBeUndefined();
    expect(getLocalizedSeo('es', '/es/privacy/')).toBeUndefined();
  });
});
