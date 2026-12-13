/** Irrigation need, scheduling, uniformity and block design. Pure functions. */
import { hazenWilliams, velocity, pumpPower, pickPipe } from './hydraulics';

/** Field capacity / wilting point by texture, volumetric % (mid-range of FAO-56 table 19). */
export const SOIL_WATER: Record<string, { fr: string; en: string; fc: number; wp: number; infiltration: number }> = {
  sand: { fr: 'Sable', en: 'Sand', fc: 12, wp: 4.5, infiltration: 30 },
  loamy_sand: { fr: 'Sable limoneux', en: 'Loamy sand', fc: 15, wp: 6.5, infiltration: 25 },
  sandy_loam: { fr: 'Limon sableux', en: 'Sandy loam', fc: 23, wp: 11, infiltration: 20 },
  loam: { fr: 'Limon', en: 'Loam', fc: 25, wp: 12, infiltration: 13 },
  silt_loam: { fr: 'Limon fin', en: 'Silt loam', fc: 29, wp: 15, infiltration: 10 },
  silty_clay_loam: { fr: 'Limon argilo-silteux', en: 'Silty clay loam', fc: 33.5, wp: 20.5, infiltration: 8 },
  silty_clay: { fr: 'Argile silteuse', en: 'Silty clay', fc: 36, wp: 23, infiltration: 5 },
  clay: { fr: 'Argile', en: 'Clay', fc: 36, wp: 22, infiltration: 4 },
};

/** Total available water in the root zone, mm (FAO-56 eq. 82). */
export const totalAvailableWater = (fcPct: number, wpPct: number, rootM: number): number => 10 * (fcPct - wpPct) * rootM;

/** p adjusted for ETc (FAO-56 table 22 footnote), bounded 0.1 to 0.8. */
export const adjustedP = (p: number, etc: number): number => Math.min(0.8, Math.max(0.1, p + 0.04 * (5 - etc)));

/** Leaching requirement for drip (Rhoades): ECw / (5·ECe − ECw). Null when the water is too saline. */
export function leachingRequirement(ecw: number, eceThreshold: number): number | null {
  const d = 5 * eceThreshold - ecw;
  if (d <= 0) return null;
  const lr = ecw / d;
  return lr >= 1 ? null : lr;
}

/** Effective rainfall for a monthly total, mm (USDA-SCS, as used by CROPWAT). */
export const effectiveRainMonthly = (p: number): number => (p <= 250 ? (p * (125 - 0.2 * p)) / 125 : 125 + 0.1 * p);

export interface BalanceDay { date: string; et0: number; rain: number; kc: number }
export interface BalanceRow { date: string; etc: number; rain: number; irrigation: number; depletion: number; percolation: number }

/**
 * Daily root-zone water balance (FAO-56 eq. 85). With `auto`, a refill to
 * field capacity is applied on each day depletion reaches RAW.
 */
export function waterBalance(days: BalanceDay[], taw: number, raw: number, opts: { initialDepletion?: number; auto?: boolean; applied?: Record<string, number> } = {}): BalanceRow[] {
  let dr = opts.initialDepletion ?? 0;
  return days.map((d) => {
    // Water stress lowers uptake once depletion passes RAW (Ks, eq. 84).
    const ks = dr <= raw ? 1 : Math.max(0, (taw - dr) / (taw - raw));
    const etc = d.et0 * d.kc * ks;
    let irrigation = opts.applied?.[d.date] ?? 0;
    let next = dr + etc - d.rain - irrigation;
    if (opts.auto && next >= raw) { irrigation += next; next = 0; }
    const percolation = next < 0 ? -next : 0;
    dr = Math.min(taw, Math.max(0, next));
    return { date: d.date, etc, rain: d.rain, irrigation, depletion: dr, percolation };
  });
}

/** Application rate of a drip/sprinkler grid, mm/h. q in L/h, spacings in m. */
export const applicationRate = (qLh: number, emitterSpacing: number, lateralSpacing: number): number =>
  qLh / (emitterSpacing * lateralSpacing);

export interface Uniformity { n: number; mean: number; min: number; cv: number; cu: number; du: number; rating: 'excellent' | 'good' | 'fair' | 'poor' }

/** Christiansen CU and low-quarter DU (%), from measured emitter flows. Needs at least 4 readings. */
export function uniformity(flows: number[]): Uniformity | null {
  const v = flows.filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
  if (v.length < 4) return null;
  const mean = v.reduce((s, x) => s + x, 0) / v.length;
  if (mean <= 0) return null;
  const dev = v.reduce((s, x) => s + Math.abs(x - mean), 0);
  const sd = Math.sqrt(v.reduce((s, x) => s + (x - mean) ** 2, 0) / (v.length - 1));
  const q = Math.max(1, Math.round(v.length / 4));
  const du = (100 * v.slice(0, q).reduce((s, x) => s + x, 0)) / q / mean;
  return {
    n: v.length, mean, min: v[0], cv: (100 * sd) / mean, cu: 100 * (1 - dev / (v.length * mean)), du,
    rating: du >= 90 ? 'excellent' : du >= 80 ? 'good' : du >= 70 ? 'fair' : 'poor',
  };
}

export interface SystemInput {
  areaM2: number;
  /** Peak crop water use, mm/day. */ etcPeak: number;
  /** Application efficiency, % */ efficiency: number;
  /** Leaching fraction, 0-1 */ leaching?: number;
  emitterFlow: number; emitterSpacing: number; lateralSpacing: number;
  /** Water source */ sourceFlow: number; hoursPerDay: number;
  /** Head components, m */ operatingHead: number; staticLift: number; otherLosses: number;
  mainLength: number; mainC?: number; pumpEfficiency: number; maxVelocity?: number;
}
export interface SystemResult {
  grossDepth: number; dailyVolume: number; rate: number; runtime: number; emitters: number; lateralMetres: number;
  totalFlow: number; zonesBySource: number; zonesByTime: number; zones: number; zoneFlow: number; hoursUsed: number;
  feasible: boolean; sourceShare: number;
  mainId: number | null; mainLabel: string | null; mainVelocity: number | null; mainLoss: number | null;
  tdh: number | null; pumpKw: number | null; energyPerDay: number | null;
}

/** Sizes a whole drip or sprinkler system: zones, main pipe and pump. */
export function designSystem(i: SystemInput): SystemResult {
  const grossDepth = i.etcPeak / (i.efficiency / 100) / (1 - (i.leaching ?? 0));
  const dailyVolume = (grossDepth * i.areaM2) / 1000;
  const rate = applicationRate(i.emitterFlow, i.emitterSpacing, i.lateralSpacing);
  const runtime = grossDepth / rate;
  const emitters = Math.round(i.areaM2 / (i.emitterSpacing * i.lateralSpacing));
  const totalFlow = (rate * i.areaM2) / 1000;
  const zonesBySource = Math.max(1, Math.ceil(totalFlow / i.sourceFlow - 1e-9));
  const zonesByTime = Math.floor(i.hoursPerDay / runtime + 1e-9);
  const feasible = zonesByTime >= 1 && zonesBySource <= zonesByTime;
  const zones = zonesBySource;
  const zoneFlow = totalFlow / zones;
  const pipe = pickPipe(zoneFlow, i.maxVelocity ?? 1.5);
  const mainLoss = pipe ? hazenWilliams(zoneFlow, pipe.id, i.mainLength, i.mainC ?? 150) : null;
  const tdh = mainLoss == null ? null : i.operatingHead + i.staticLift + i.otherLosses + mainLoss;
  const pumpKw = tdh == null ? null : pumpPower(zoneFlow, tdh, i.pumpEfficiency);
  return {
    grossDepth, dailyVolume, rate, runtime, emitters, lateralMetres: i.areaM2 / i.lateralSpacing, totalFlow,
    zonesBySource, zonesByTime, zones, zoneFlow, hoursUsed: zones * runtime, feasible,
    sourceShare: (100 * dailyVolume) / (i.sourceFlow * i.hoursPerDay),
    mainId: pipe?.id ?? null, mainLabel: pipe?.label ?? null, mainVelocity: pipe ? velocity(zoneFlow, pipe.id) : null, mainLoss,
    tdh, pumpKw, energyPerDay: pumpKw == null ? null : pumpKw * zones * runtime,
  };
}

/** Plants per hectare. */
export const plantsPerHa = (rowSpacing: number, plantSpacing: number, rowsPerBed = 1): number =>
  (10_000 * rowsPerBed) / (rowSpacing * plantSpacing);
