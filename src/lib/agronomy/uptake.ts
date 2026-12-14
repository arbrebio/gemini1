/**
 * Nutrient needs of each crop: total kg/ha taken up at a given yield (t/ha).
 * `null` means no reliable figure was found: the app then asks for a value
 * instead of guessing. P and K are oxides (P2O5, K2O), Ca and Mg too.
 */
export const ELEMENTS = ['n', 'p2o5', 'k2o', 'cao', 'mgo'] as const;
export type Element = (typeof ELEMENTS)[number];
export type Amounts = Record<Element, number>;
export type MaybeAmounts = Record<Element, number | null>;
export const ELEMENT_LABEL: Record<Element, string> = { n: 'N', p2o5: 'P₂O₅', k2o: 'K₂O', cao: 'CaO', mgo: 'MgO' };

type Five = [n: number, p: number | null, k: number, ca: number | null, mg: number | null];
interface Uptake {
  /** [yield t/ha, kg/ha of N, P2O5, K2O, CaO, MgO]; one point is applied per tonne. */ points: [number, Five][];
  /** whole: whole plant; harvest: only what leaves with the crop (trees also need nutrients to grow). */ basis: 'whole' | 'harvest';
  source: string; /** Generic value, not measured on this crop. */ generic?: boolean;
  /** Share of the total taken up in the 4 growth stages. */ curve?: [number, number, number, number];
}
const FRUIT: Uptake['curve'] = [0.08, 0.32, 0.4, 0.2], LEAF: Uptake['curve'] = [0.1, 0.4, 0.4, 0.1], GRAIN: Uptake['curve'] = [0.12, 0.38, 0.42, 0.08];
const FAO = 'FAO Fertilizer and Plant Nutrition Bulletin 16 (IFA 1992)', ZA = 'horticulture.org.za, vegetable uptake table', HAIFA = 'Haifa crop guide';

export const UPTAKE: Record<string, Uptake> = {
  tomato: { points: [[1, [2.8, 1.3, 3.8, null, null]]], basis: 'whole', source: 'FAO Fertilizer and Plant Nutrition Bulletin 16', curve: FRUIT },
  pepper: { points: [[25, [140, 35, 201, 107, 32]], [100, [384, 101, 585, 244, 81]], [200, [710, 189, 1096, 427, 146]]], basis: 'whole', source: HAIFA, curve: FRUIT },
  cucumber: { points: [[40, [144, 62, 257, 194, 46]], [80, [239, 104, 427, 299, 74]], [120, [323, 141, 578, 382, 97]], [300, [667, 293, 1197, 698, 190]]], basis: 'whole', source: HAIFA, curve: [0.06, 0.34, 0.4, 0.2] },
  eggplant: { points: [[1, [2, 0.57, 2.89, null, null]]], basis: 'whole', source: ZA, curve: FRUIT },
  melon: { points: [[1, [2.5, 1.15, 3.61, null, null]]], basis: 'whole', source: ZA, generic: true, curve: FRUIT },
  watermelon: { points: [[1, [2.5, 1.15, 3.61, null, null]]], basis: 'whole', source: ZA, generic: true, curve: FRUIT },
  okra: { points: [[1, [2.5, 1.15, 3.61, null, null]]], basis: 'whole', source: ZA, generic: true, curve: FRUIT },
  lettuce: { points: [[1, [2.5, 1.15, 3.61, null, null]]], basis: 'whole', source: ZA, generic: true, curve: LEAF },
  cabbage: { points: [[1, [2.5, 1.15, 3.61, null, null]]], basis: 'whole', source: ZA, curve: LEAF },
  onion: { points: [[1, [2.5, 1.83, 2.41, null, null]]], basis: 'whole', source: ZA, curve: LEAF },
  maize: { points: [[9.5, [191, 89, 235, 57, 73]]], basis: 'whole', source: FAO, curve: GRAIN },
  rice: { points: [[1, [20, 11, 30, 9.8, 5]]], basis: 'whole', source: 'FAO Bulletin 16 (Yoshida 1981)', curve: GRAIN },
  cotton: { points: [[2.5, [156, 36, 151, 168, 40]]], basis: 'whole', source: FAO, curve: GRAIN },
  cassava: { points: [[37, [198, 70, 220, 143, 47]]], basis: 'whole', source: FAO, curve: LEAF },
  banana: { points: [[30, [198, 68, 734, 165, 92]], [60, [339, 114, 1268, 273, 155]]], basis: 'whole', source: HAIFA, curve: [0.35, 0.4, 0.2, 0.05] },
  pineapple: { points: [[72, [452, 245, 1082, 180, 209]]], basis: 'whole', source: 'Pegoraro et al. 2014, Rev. Bras. Ciênc. Solo 38(3)', curve: [0.03, 0.17, 0.78, 0.02] },
  oil_palm: { points: [[1, [2.94, 1.01, 4.47, 1.13, 1.28]]], basis: 'harvest', source: 'Ng & Thamboo 1967, Ng 1977 (per t of bunches)' },
  cocoa: { points: [[1, [35, 13.7, 72.3, null, null]]], basis: 'harvest', source: 'Zenodo 24800050 (per t of dry beans, husks included)' },
  coffee: { points: [[1, [48, null, 57, null, null]]], basis: 'harvest', source: 'Salvador et al. 2025 (robusta, middle of range)' },
  rubber: { points: [[1, [8, 4.6, 8.4, null, null]]], basis: 'harvest', source: 'PR107 clone, mean content of dry rubber' },
  citrus: { points: [[1, [1.77, 0.51, 3.19, null, null]]], basis: 'harvest', source: 'IFA World Fertilizer Use Manual (orange)' },
  mango: { points: [[1, [1.1, 0.46, 1.8, null, null]]], basis: 'harvest', source: 'CSIRO EA00047' },
};

/** Nutrients taken up (kg/ha) for a target yield: linear between published points, proportional outside them. */
export function cropUptake(cropId: string, yieldTha: number): MaybeAmounts | null {
  const u = UPTAKE[cropId];
  if (!u || !(yieldTha > 0)) return null;
  const at = (i: number): number | null => {
    const p = u.points.map(([y, v]) => [y, v[i]] as const), first = p[0], last = p[p.length - 1];
    if (first[1] == null) return null;
    if (yieldTha <= first[0]) return (first[1] * yieldTha) / first[0];
    if (yieldTha >= last[0]) return (last[1]! * yieldTha) / last[0];
    const k = p.findIndex(([y]) => y >= yieldTha), [y0, v0] = p[k - 1], [y1, v1] = p[k];
    return v0! + ((v1! - v0!) * (yieldTha - y0)) / (y1 - y0);
  };
  return Object.fromEntries(ELEMENTS.map((e, i) => [e, at(i)])) as MaybeAmounts;
}

export const uptakeCurve = (cropId: string): [number, number, number, number] => UPTAKE[cropId]?.curve ?? FRUIT!;

/** Cumulative share (0-1) of the season's uptake reached at the end of a day. Trees: even over the year. */
export function uptakeShare(cropId: string, stages: number[] | null, day: number): number {
  if (day <= 0) return 0;
  if (!stages) return Math.min(1, day / 365);
  let left = day, sum = 0;
  const curve = uptakeCurve(cropId);
  for (let i = 0; i < 4; i++) {
    if (left <= stages[i]) return sum + (curve[i] * left) / stages[i];
    left -= stages[i]; sum += curve[i];
  }
  return 1;
}
