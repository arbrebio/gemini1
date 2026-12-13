/** Nutrient solution design. Concentrations in mg/L (ppm) of the element. */

export const NUTRIENTS = ['N', 'P', 'K', 'Ca', 'Mg', 'S'] as const;
export type Nutrient = (typeof NUTRIENTS)[number];
export type Solution = Record<Nutrient, number>;

/** Label conversions: oxide to element. */
export const p2o5ToP = (x: number) => x * 0.4364;
export const k2oToK = (x: number) => x * 0.8301;

export interface Fertilizer { id: string; fr: string; en: string; tank: 'A' | 'B'; /** % by weight */ c: Partial<Solution>; /** % N as ammonium */ nh4?: number }

export const FERTILIZERS: Fertilizer[] = [
  { id: 'cano3', fr: 'Nitrate de calcium (15,5-0-0 + 19 Ca)', en: 'Calcium nitrate (15.5-0-0 + 19 Ca)', tank: 'A', c: { N: 15.5, Ca: 19 }, nh4: 1.1 },
  { id: 'kno3', fr: 'Nitrate de potassium (13-0-46)', en: 'Potassium nitrate (13-0-46)', tank: 'A', c: { N: 13, K: 38.2 } },
  { id: 'mkp', fr: 'Phosphate monopotassique MKP (0-52-34)', en: 'Monopotassium phosphate MKP (0-52-34)', tank: 'B', c: { P: 22.7, K: 28.2 } },
  { id: 'mgso4', fr: 'Sulfate de magnésium (9,8 Mg)', en: 'Magnesium sulphate (9.8 Mg)', tank: 'B', c: { Mg: 9.8, S: 13 } },
  { id: 'k2so4', fr: 'Sulfate de potassium (0-0-50)', en: 'Potassium sulphate (0-0-50)', tank: 'B', c: { K: 41.5, S: 18 } },
  { id: 'map', fr: 'Phosphate monoammonique MAP (12-61-0)', en: 'Monoammonium phosphate MAP (12-61-0)', tank: 'B', c: { N: 12, P: 26.6 }, nh4: 12 },
  { id: 'mgno3', fr: 'Nitrate de magnésium (11-0-0)', en: 'Magnesium nitrate (11-0-0)', tank: 'A', c: { N: 10.9, Mg: 9.5 } },
  { id: 'nh4no3', fr: "Nitrate d'ammonium (33,5-0-0)", en: 'Ammonium nitrate (33.5-0-0)', tank: 'A', c: { N: 33.5 }, nh4: 16.75 },
];

/** Starting points only: always adjust to the crop stage and to drain / leaf analyses. */
export const RECIPES: Record<string, { fr: string; en: string; t: Solution }> = {
  tomato: { fr: 'Tomate (production)', en: 'Tomato (production)', t: { N: 190, P: 45, K: 310, Ca: 185, Mg: 45, S: 70 } },
  cucumber: { fr: 'Concombre', en: 'Cucumber', t: { N: 200, P: 40, K: 260, Ca: 170, Mg: 40, S: 50 } },
  pepper: { fr: 'Poivron', en: 'Pepper', t: { N: 190, P: 45, K: 270, Ca: 180, Mg: 45, S: 60 } },
  lettuce: { fr: 'Laitue', en: 'Lettuce', t: { N: 165, P: 40, K: 220, Ca: 150, Mg: 35, S: 45 } },
};

export interface NutrientPlan {
  /** g of each fertilizer per m³ of final solution */ doses: { id: string; g: number }[];
  achieved: Solution; /** % deviation from target; null when the target is 0 */ deviation: Record<Nutrient, number | null>;
  /** Estimated EC, dS/m */ ec: number; nh4Share: number; withinTolerance: boolean;
}

const MEQ: Record<'K' | 'Ca' | 'Mg' | 'Na' | 'NH4N', number> = { K: 39.1, Ca: 20.04, Mg: 12.15, Na: 22.99, NH4N: 14.01 };

/** EC estimate from the sum of cations: about 1 dS/m per 10 meq/L. */
export const estimateEc = (x: { K: number; Ca: number; Mg: number; Na?: number; NH4N?: number }): number =>
  (x.K / MEQ.K + x.Ca / MEQ.Ca + x.Mg / MEQ.Mg + (x.Na ?? 0) / MEQ.Na + (x.NH4N ?? 0) / MEQ.NH4N) / 10;

/**
 * Finds non-negative fertilizer doses that best match the target (weighted
 * least squares, relative error per nutrient). Salts bring several elements
 * at once, so an exact match is not always possible: `deviation` says how far
 * each nutrient ends up, and `withinTolerance` is false beyond ±10 %
 * (sulphur, which plants tolerate widely, is allowed ±50 %).
 */
export function solveNutrientSolution(target: Solution, available: string[], water: Partial<Solution> & { Na?: number } = {}): NutrientPlan {
  const salts = FERTILIZERS.filter((f) => available.includes(f.id));
  const weight: Solution = { N: 1, P: 1, K: 1, Ca: 1, Mg: 1, S: 0.15 };
  const need = NUTRIENTS.map((n) => Math.max(0, target[n] - (water[n] ?? 0)));
  const scale = NUTRIENTS.map((n) => weight[n] / Math.max(target[n], 10));
  // mg/L brought by 1 g/m³ equals the weight fraction.
  const a = salts.map((s) => NUTRIENTS.map((n, i) => ((s.c[n] ?? 0) / 100) * scale[i]));
  const b = need.map((v, i) => v * scale[i]);
  const x = salts.map(() => 0);
  const residual = [...b];
  for (let it = 0; it < 20_000; it++) {
    let moved = 0;
    for (let j = 0; j < salts.length; j++) {
      const norm = a[j].reduce((s, v) => s + v * v, 0);
      if (!norm) continue;
      const step = a[j].reduce((s, v, i) => s + v * residual[i], 0) / norm;
      const next = Math.max(0, x[j] + step), d = next - x[j];
      if (d) { x[j] = next; a[j].forEach((v, i) => { residual[i] -= v * d; }); moved = Math.max(moved, Math.abs(d)); }
    }
    if (moved < 1e-7) break;
  }
  const achieved = {} as Solution, deviation = {} as NutrientPlan['deviation'];
  for (const n of NUTRIENTS) {
    achieved[n] = (water[n] ?? 0) + salts.reduce((s, f, j) => s + (x[j] * (f.c[n] ?? 0)) / 100, 0);
    deviation[n] = target[n] > 0 ? (100 * (achieved[n] - target[n])) / target[n] : null;
  }
  const nh4 = salts.reduce((s, f, j) => s + (x[j] * (f.nh4 ?? 0)) / 100, 0);
  return {
    doses: salts.map((s, j) => ({ id: s.id, g: x[j] })).filter((d) => d.g > 0.05), achieved, deviation,
    ec: estimateEc({ ...achieved, Na: water.Na, NH4N: nh4 }), nh4Share: achieved.N > 0 ? (100 * nh4) / achieved.N : 0,
    withinTolerance: NUTRIENTS.every((n) => deviation[n] == null || Math.abs(deviation[n]!) <= (n === 'S' ? 50 : 10)),
  };
}

/** kg of a salt to weigh for a concentrated stock tank. */
export const stockTankKg = (gPerM3: number, tankLitres: number, dilution: number): number => (gPerM3 * (tankLitres / 1000) * dilution) / 1000;

/** Drain fraction, %. */
export const drainPct = (drain: number, supplied: number): number => (100 * drain) / supplied;

/** Sodium adsorption ratio from mg/L. */
export const sar = (na: number, ca: number, mg: number): number => na / MEQ.Na / Math.sqrt((ca / MEQ.Ca + mg / MEQ.Mg) / 2);
