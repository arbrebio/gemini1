/** Yield, yield gap and efficiency indicators. */

export const tonnesPerHa = (kg: number, areaM2: number): number => (kg * 10) / areaM2;

export interface YieldGap { gap: number; gapPct: number; attainment: number }
export function yieldGap(actual: number, target: number): YieldGap | null {
  if (!(target > 0)) return null;
  return { gap: target - actual, gapPct: (100 * (target - actual)) / target, attainment: (100 * actual) / target };
}

/** Irrigation water productivity, kg of produce per m³ applied. */
export const waterProductivity = (kg: number, waterM3: number): number | null => (waterM3 > 0 ? kg / waterM3 : null);
/** Partial factor productivity, kg of produce per kg of nutrient applied. */
export const nutrientProductivity = (kg: number, nutrientKg: number): number | null => (nutrientKg > 0 ? kg / nutrientKg : null);

/** USDA soil texture class from sand / silt / clay percentages. */
export function soilTexture(sand: number, silt: number, clay: number): string | null {
  if (Math.abs(sand + silt + clay - 100) > 2) return null;
  if (silt + 1.5 * clay < 15) return 'sand';
  if (silt + 2 * clay < 30) return 'loamy_sand';
  if ((clay >= 7 && clay < 20 && sand > 52) || (clay < 7 && silt < 50)) return 'sandy_loam';
  if (clay >= 7 && clay < 27 && silt >= 28 && silt < 50 && sand <= 52) return 'loam';
  if (silt >= 80 && clay < 12) return 'silt';
  if ((silt >= 50 && clay >= 12 && clay < 27) || (silt >= 50 && silt < 80 && clay < 12)) return 'silt_loam';
  if (clay >= 20 && clay < 35 && silt < 28 && sand > 45) return 'sandy_clay_loam';
  if (clay >= 27 && clay < 40 && sand > 20 && sand <= 45) return 'clay_loam';
  if (clay >= 27 && clay < 40 && sand <= 20) return 'silty_clay_loam';
  if (clay >= 35 && sand > 45) return 'sandy_clay';
  if (clay >= 40 && silt >= 40) return 'silty_clay';
  return 'clay';
}
