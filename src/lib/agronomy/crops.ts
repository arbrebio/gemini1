/**
 * Crop reference data. Kc, stage lengths, depletion fraction p and rooting
 * depth come from FAO-56 tables 11, 12 and 22; salinity thresholds from
 * FAO-29 (Maas-Hoffman). `approx` marks crops FAO-56 does not cover: their
 * values are borrowed from a similar crop and must be confirmed locally.
 */
export interface Crop {
  id: string; fr: string; en: string;
  kc: [ini: number, mid: number, end: number];
  /** Initial, development, mid, late (days). Empty for perennials. */
  stages: [number, number, number, number] | null;
  p: number;
  rootDepth: number;            // m, maximum effective
  tBase: number; tCap: number | null;
  ecThreshold: number | null;   // ECe dS/m at which yield starts to fall
  ecSlope: number | null;       // % yield loss per dS/m above it
  approx?: boolean;
}

const c = (id: string, fr: string, en: string, kc: Crop['kc'], stages: Crop['stages'], p: number, rootDepth: number,
  tBase: number, tCap: number | null, ecThreshold: number | null, ecSlope: number | null, approx = false): Crop =>
  ({ id, fr, en, kc, stages, p, rootDepth, tBase, tCap, ecThreshold, ecSlope, ...(approx ? { approx } : {}) });

export const CROPS: Crop[] = [
  c('tomato', 'Tomate', 'Tomato', [0.6, 1.15, 0.8], [30, 40, 45, 30], 0.4, 1.0, 10, 30, 2.5, 9.9),
  c('pepper', 'Poivron / piment', 'Pepper', [0.6, 1.05, 0.9], [30, 35, 40, 20], 0.3, 0.75, 10, 30, 1.5, 14),
  c('eggplant', 'Aubergine', 'Eggplant', [0.6, 1.05, 0.9], [30, 40, 40, 20], 0.45, 0.9, 12, 32, 1.1, 6.9),
  c('cucumber', 'Concombre', 'Cucumber', [0.6, 1.0, 0.75], [20, 30, 40, 15], 0.5, 0.9, 12, 32, 2.5, 13),
  c('melon', 'Melon', 'Melon', [0.5, 1.05, 0.75], [25, 35, 40, 20], 0.4, 1.0, 12, 32, 1.0, 8.4),
  c('watermelon', 'Pastèque', 'Watermelon', [0.4, 1.0, 0.75], [20, 30, 30, 30], 0.4, 1.0, 12, 32, null, null),
  c('lettuce', 'Laitue', 'Lettuce', [0.7, 1.0, 0.95], [20, 30, 15, 10], 0.3, 0.4, 4, 28, 1.3, 13),
  c('cabbage', 'Chou', 'Cabbage', [0.7, 1.05, 0.95], [40, 60, 50, 15], 0.45, 0.65, 5, 28, 1.8, 9.7),
  c('onion', 'Oignon', 'Onion', [0.7, 1.05, 0.75], [15, 25, 70, 40], 0.3, 0.45, 7, 30, 1.2, 16),
  c('okra', 'Gombo', 'Okra', [0.6, 1.0, 0.9], [20, 30, 40, 20], 0.45, 0.8, 15, 35, null, null, true),
  c('maize', 'Maïs', 'Maize', [0.3, 1.2, 0.6], [20, 35, 40, 30], 0.55, 1.3, 10, 30, 1.7, 12),
  c('rice', 'Riz', 'Rice', [1.05, 1.2, 0.75], [30, 30, 60, 30], 0.2, 0.75, 10, 35, 3.0, 12),
  c('cotton', 'Coton', 'Cotton', [0.35, 1.15, 0.6], [30, 50, 60, 55], 0.65, 1.3, 15.5, 35, 7.7, 5.2),
  c('cassava', 'Manioc', 'Cassava', [0.3, 0.8, 0.3], [20, 40, 90, 60], 0.35, 0.65, 13, 35, null, null),
  c('banana', 'Banane / plantain', 'Banana / plantain', [0.5, 1.1, 1.0], [120, 90, 120, 60], 0.35, 0.7, 14, 34, null, null),
  c('pineapple', 'Ananas', 'Pineapple', [0.5, 0.3, 0.3], [60, 120, 600, 10], 0.5, 0.45, 15, 34, null, null),
  c('oil_palm', 'Palmier à huile', 'Oil palm', [0.95, 1.0, 1.0], null, 0.65, 0.9, 15, 34, null, null),
  c('cocoa', 'Cacao', 'Cocoa', [1.0, 1.05, 1.05], null, 0.3, 0.85, 15, 33, null, null),
  c('coffee', 'Café', 'Coffee', [0.9, 0.95, 0.95], null, 0.4, 1.2, 12, 32, null, null),
  c('rubber', 'Hévéa', 'Rubber', [0.95, 1.0, 1.0], null, 0.4, 1.25, 15, 34, null, null),
  c('citrus', 'Agrumes', 'Citrus', [0.7, 0.65, 0.7], null, 0.5, 1.3, 12.5, 36, 1.7, 16),
  c('mango', 'Mangue', 'Mango', [0.7, 0.75, 0.7], null, 0.5, 1.3, 13, 36, null, null, true),
  c('other', 'Autre culture', 'Other crop', [0.5, 1.0, 0.8], [25, 35, 40, 20], 0.4, 0.6, 10, 32, null, null, true),
];

export const cropById = (id: string | null | undefined): Crop | null => CROPS.find((x) => x.id === id) ?? null;

/** Kc on a given day after planting (FAO-56 fig. 34: flat, linear, flat, linear). */
export function kcOnDay(crop: Crop, day: number): number {
  const [ini, mid, end] = crop.kc;
  if (!crop.stages) return mid;
  const [a, b, m, l] = crop.stages;
  if (day <= a) return ini;
  if (day <= a + b) return ini + ((mid - ini) * (day - a)) / b;
  if (day <= a + b + m) return mid;
  if (day <= a + b + m + l) return mid + ((end - mid) * (day - a - b - m)) / l;
  return end;
}

/** Relative yield (%) for a soil salinity ECe, Maas-Hoffman. */
export function salinityYield(crop: Crop, ece: number): number | null {
  if (crop.ecThreshold == null || crop.ecSlope == null) return null;
  return Math.max(0, Math.min(100, 100 - crop.ecSlope * (ece - crop.ecThreshold)));
}
