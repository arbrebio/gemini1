// Country targeting per site language, emitted as regional hreflang tags
// (all pointing at the same language URL) so Google serves each version in
// the right markets:
//  - fr: Côte d'Ivoire first, then francophone West Africa, then the wider
//        French-speaking world
//  - en: countries where English is a primary language
//  - es: Spain and Spanish-speaking countries
//  - af: South Africa (and Namibia)
export const HREFLANG_REGIONS: Record<'en' | 'fr' | 'es' | 'af', string[]> = {
  fr: [
    'fr-CI',
    // Francophone West Africa
    'fr-SN', 'fr-ML', 'fr-BF', 'fr-NE', 'fr-GN', 'fr-BJ', 'fr-TG',
    // Central Africa and the wider French-speaking world
    'fr-CM', 'fr-GA', 'fr-CG', 'fr-CD', 'fr-MG', 'fr-FR', 'fr-BE', 'fr-CH', 'fr-CA',
  ],
  en: ['en-US', 'en-GB', 'en-CA', 'en-AU', 'en-NZ', 'en-IE', 'en-ZA', 'en-NG', 'en-GH', 'en-KE'],
  es: ['es-ES', 'es-419', 'es-MX', 'es-CO', 'es-AR', 'es-PE', 'es-CL', 'es-US', 'es-GQ'],
  af: ['af-ZA', 'af-NA'],
};

/** Open Graph locale per language (primary market). */
export const OG_LOCALE: Record<string, string> = { en: 'en_US', fr: 'fr_FR', es: 'es_ES', af: 'af_ZA' };
