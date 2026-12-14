/**
 * Planting plan and daily needs of a crop cycle. Pure functions: the same
 * inputs always give the same figures, and each one can be checked by hand.
 * Water: FAO-56 (ET0 × Kc, root-zone balance). Nutrition: uptake.ts.
 */
import { et0Hargreaves, et0PenmanMonteith, dayOfYear } from './climate';
import { cropById, kcOnDay, type Crop } from './crops';
import { addDays, daysBetween, type Message } from './dosing';
import { adjustedP, leachingRequirement, SOIL_WATER, totalAvailableWater } from './irrigation';
import { cropUptake, ELEMENTS, ELEMENT_LABEL, UPTAKE, uptakeShare, type Amounts, type Element, type MaybeAmounts } from './uptake';

export interface PlanSettings {
  plant_count?: number | null; row_spacing_m?: number | null; plant_spacing_m?: number | null;
  stages?: [number, number, number, number] | null; harvest_from?: string | null;
  efficiency_pct?: number | null; greenhouse_factor?: number | null; emitter_lh?: number | null; emitters_per_plant?: number | null;
  water_ec?: number | null; drain_pct?: number | null; fert_interval_days?: number | null; sprayer_l?: number | null;
  /** Total season need entered by the engineer, kg/ha: replaces the calculated one. */ need_kg_ha?: Partial<MaybeAmounts> | null;
  /** Supplied by soil, water and manure, kg/ha. */ credit_kg_ha?: Partial<MaybeAmounts> | null;
  use_pct?: Partial<MaybeAmounts> | null;
  /** Monthly means of ET0 and rain (mm/day), NASA POWER. */ normals?: { key: string; et0: number[]; rain: number[]; years: string } | null;
}
export interface PlanPlot { system: string; area_m2: number | null; lat: number | null; lon: number | null; soil: string | null; irrigation: string | null }
export interface PlanCycle { crop: string; planted_on: string; ended_on: string | null; density_m2: number | null; target_yield: number | null; plan: PlanSettings | null }
export interface FieldRecord { type: string; recorded_at: string; status: string; data: Record<string, any>; derived: Record<string, any> }
export interface WeatherDay { date: string; et0: number | null; rain: number | null }

export const STAGES: Record<string, Message> = {
  before: { fr: 'Avant plantation', en: 'Before planting' }, initial: { fr: 'Installation', en: 'Establishment' }, development: { fr: 'Croissance', en: 'Development' },
  mid: { fr: 'Pleine production', en: 'Mid-season' }, late: { fr: 'Fin de cycle', en: 'Late season' }, ended: { fr: 'Cycle terminé', en: 'Cycle over' }, perennial: { fr: 'Plantation pérenne', en: 'Perennial crop' },
};
/** Application efficiency by irrigation method, %. Usual design values; a measured one is better. */
export const EFFICIENCY: Record<string, number> = { drip: 90, micro: 85, pivot: 80, sprinkler: 75, surface: 60, none: 100 };
/** Share of applied fertilizer the crop uses, %. Drip: ratio of uptake to recommended rate in Haifa guides. */
const USE: Record<'drip' | 'other', Amounts> = { drip: { n: 83, p2o5: 45, k2o: 77, cao: 100, mgo: 100 }, other: { n: 55, p2o5: 25, k2o: 60, cao: 80, mgo: 80 } };

export interface Setup {
  crop: Crop; area: number | null; plants: number | null; length: number; efficiency: number; leaching: number; drain: number; etFactor: number; interval: number;
  /** kg/ha to apply over the season; null when unknown. */ rates: MaybeAmounts; uptake: MaybeAmounts | null; missing: (Message & { key: string; required: boolean })[];
}
export function setup(cycle: PlanCycle, plot: PlanPlot): Setup {
  const s = cycle.plan ?? {}, base = cropById(cycle.crop) ?? cropById('other')!, crop: Crop = { ...base, stages: s.stages ?? base.stages };
  const area = plot.area_m2, plants = s.plant_count ?? (area && cycle.density_m2 ? Math.round(area * cycle.density_m2) : null), soilless = plot.system === 'soilless';
  const drain = soilless ? s.drain_pct ?? 25 : 0, missing: Setup['missing'] = [], need = (key: string, required: boolean, fr: string, en: string) => missing.push({ key, required, fr, en });
  if (!area) need('area', true, 'Surface de la parcelle', 'Plot area');
  if (!plants) need('plants', true, 'Nombre de plants', 'Number of plants');
  if (plot.lat == null || plot.lon == null) need('position', true, 'Localisation de la parcelle (carte)', 'Plot position (map)');
  if (!cycle.target_yield && !ELEMENTS.some((e) => s.need_kg_ha?.[e] != null)) need('target_yield', true, 'Objectif de rendement, ou besoins en éléments saisis', 'Target yield, or nutrient needs entered by hand');
  if (!soilless && !(plot.soil && SOIL_WATER[plot.soil])) need('soil', false, 'Texture du sol (réserve en eau)', 'Soil texture (water storage)');
  if (!plot.irrigation) need('irrigation', false, 'Mode d’irrigation', 'Irrigation method');
  if (plot.irrigation !== 'none' && !(s.emitter_lh && s.emitters_per_plant)) need('emitter', false, 'Débit et nombre de goutteurs par plant (durée d’arrosage)', 'Emitter flow and number per plant (run time)');
  if (s.water_ec == null) need('water_ec', false, 'EC de l’eau d’irrigation', 'Irrigation water EC');
  if (!s.harvest_from) need('harvest_from', false, 'Date prévue de première récolte (délais avant récolte)', 'Planned first harvest (pre-harvest intervals)');

  const uptake = cropUptake(cycle.crop, cycle.target_yield ?? 0), dripLike = soilless || ['drip', 'micro'].includes(plot.irrigation ?? '');
  const rates = Object.fromEntries(ELEMENTS.map((e) => {
    const total = s.need_kg_ha?.[e] ?? uptake?.[e] ?? null;
    if (total == null) return [e, null];
    const use = s.use_pct?.[e] ?? (soilless ? 100 - drain : USE[dripLike ? 'drip' : 'other'][e]);
    return [e, Math.max(0, total - (s.credit_kg_ha?.[e] ?? 0)) / (use / 100)];
  })) as MaybeAmounts;
  const unknown = ELEMENTS.filter((e) => rates[e] == null);
  if (unknown.length && unknown.length < 5) need('elements', false, `Besoin en ${unknown.map((e) => ELEMENT_LABEL[e]).join(', ')} (aucune référence fiable : à saisir)`, `Need for ${unknown.map((e) => ELEMENT_LABEL[e]).join(', ')} (no reliable reference: enter it)`);
  const lr = !soilless && s.water_ec != null && crop.ecThreshold != null ? leachingRequirement(s.water_ec, crop.ecThreshold) : 0;
  if (lr == null) need('salinity', false, 'Eau trop salée pour cette culture : lessivage impossible', 'Water too saline for this crop: leaching cannot cope');
  return {
    crop, area, plants, length: crop.stages ? crop.stages.reduce((a, b) => a + b, 0) : 365, efficiency: s.efficiency_pct ?? EFFICIENCY[plot.irrigation ?? 'drip'] ?? 90, leaching: lr ?? 0, drain,
    etFactor: plot.system === 'open_field' ? 1 : s.greenhouse_factor ?? 0.75, interval: s.fert_interval_days ?? 7, rates, uptake, missing,
  };
}

export function stageOn(crop: Crop, day: number): string {
  if (day < 1) return 'before';
  if (!crop.stages) return 'perennial';
  const [a, b, m, l] = crop.stages;
  return day <= a ? 'initial' : day <= a + b ? 'development' : day <= a + b + m ? 'mid' : day <= a + b + m + l ? 'late' : 'ended';
}
/** 1 on the planting day. */
export const dayNumber = (cycle: Pick<PlanCycle, 'planted_on'>, date: string): number => daysBetween(cycle.planted_on, date) + 1;

/** Roots grow from 0.2 m to their full depth by the end of the development stage. */
export function rootDepth(crop: Crop, day: number): number {
  if (!crop.stages) return crop.rootDepth;
  return 0.2 + (Math.max(0.2, crop.rootDepth) - 0.2) * Math.min(1, Math.max(0, day) / (crop.stages[0] + crop.stages[1]));
}

export type EtSource = 'site' | 'satellite' | 'normal';
/** ET0 and rain of one day: site reading first, then NASA POWER, then the monthly mean. */
export function weatherOn(date: string, plot: PlanPlot, settings: PlanSettings | null, records: FieldRecord[], days: Map<string, WeatherDay>): { et0: number | null; source: EtSource | null; rain: number | null } {
  const r = records.filter((x) => x.type === 'climate' && x.status !== 'rejected' && x.recorded_at.slice(0, 10) === date), d = days.get(date), month = Number(date.slice(5, 7)) - 1;
  const rain = r.find((x) => x.data.rain_mm != null)?.data.rain_mm ?? d?.rain ?? null, t = r.find((x) => x.data.t_max != null && x.data.t_min != null)?.data;
  // Readings taken inside a greenhouse do not describe the outdoor reference surface of ET0.
  if (t && plot.lat != null && plot.system === 'open_field') {
    const doy = dayOfYear(date), rh = t.rh_mean ?? (t.rh_max != null && t.rh_min != null ? (t.rh_max + t.rh_min) / 2 : null);
    const et0 = rh != null && t.wind_ms != null && t.rs_mj != null ? et0PenmanMonteith({ tmax: t.t_max, tmin: t.t_min, rhMean: rh, u2: t.wind_ms, rs: t.rs_mj, latDeg: plot.lat, elevation: 0, doy }) : d?.et0 == null ? et0Hargreaves(t.t_max, t.t_min, plot.lat, doy) : null;
    if (et0 != null) return { et0, source: 'site', rain };
  }
  if (d?.et0 != null) return { et0: d.et0, source: 'satellite', rain };
  const n = settings?.normals?.et0[month];
  return n != null ? { et0: n, source: 'normal', rain } : { et0: null, source: null, rain };
}

export interface WaterNeed {
  kc: number; et0: number | null; et0Source: EtSource | null; etc: number | null;
  /** Root-zone deficit before today's use, mm; null when it cannot be known. */ deficit: number | null; raw: number | null; taw: number | null;
  /** To apply today: net and gross depth, then volumes and time. */ netMm: number | null; grossMm: number | null; m3: number | null; lPerPlant: number | null; minutes: number | null;
  status: 'apply' | 'wait' | 'rainfed' | 'unknown'; notes: Message[];
}
/** Older days no longer change the soil water of today. */
export const BALANCE_DAYS = 180;
export interface Context { cycle: PlanCycle; plot: PlanPlot; records: FieldRecord[]; weather: WeatherDay[] }

export function waterNeed(c: Context, date: string, adjustPct = 0): WaterNeed {
  const s = setup(c.cycle, c.plot), day = dayNumber(c.cycle, date), kc = kcOnDay(s.crop, Math.max(1, day)), days = new Map(c.weather.map((d) => [d.date, d])), notes: Message[] = [];
  const at = (d: string) => weatherOn(d, c.plot, c.cycle.plan, c.records, days), w = at(date), etc = w.et0 == null ? null : w.et0 * s.etFactor * kc, stage = stageOn(s.crop, day);
  const out: WaterNeed = { kc, et0: w.et0, et0Source: w.source, etc, deficit: null, raw: null, taw: null, netMm: null, grossMm: null, m3: null, lPerPlant: null, minutes: null, status: 'unknown', notes };
  if (etc == null || stage === 'before' || stage === 'ended') return out;
  if (w.source === 'normal') notes.push({ fr: 'ET0 du jour estimée par la moyenne mensuelle (pas encore de mesure).', en: 'Today’s ET0 is the monthly mean (no reading yet).' });
  if (c.plot.irrigation === 'none') return { ...out, status: 'rainfed' };

  // Water that reached the roots, by day.
  const applied = new Map<string, number>(), useful = (s.efficiency / 100) * (1 - s.leaching) * (1 - s.drain / 100);
  for (const r of c.records) if (r.type === 'irrigation' && r.status !== 'rejected' && r.derived.depth_mm != null) { const d = r.recorded_at.slice(0, 10); applied.set(d, (applied.get(d) ?? 0) + r.derived.depth_mm * useful); }
  let net = etc; // soilless: no reserve, replaced every day
  if (c.plot.system !== 'soilless') {
    const soil = c.plot.soil ? SOIL_WATER[c.plot.soil] : undefined, first = [...applied.keys()].filter((d) => d >= c.cycle.planted_on && d < date).sort()[0];
    if (!soil) notes.push({ fr: 'Texture du sol inconnue : la dose remplace seulement la consommation du jour.', en: 'Soil texture unknown: the dose only replaces today’s use.' });
    else if (day > 3 && !first) notes.push({ fr: 'Aucun arrosage enregistré depuis la plantation : le déficit du sol est inconnu, la dose remplace la consommation du jour.', en: 'No irrigation recorded since planting: the soil deficit is unknown, the dose replaces today’s use.' });
    else {
      // The plot is taken to be at field capacity on the first day of the balance. When records start late,
      // the balance starts with them: earlier irrigation is unknown, not absent.
      const late = first ? dayNumber(c.cycle, first) : 1;
      let dr = 0, gaps = 0;
      if (late > 3) notes.push({ fr: `Bilan du sol calculé à partir du premier arrosage enregistré (${first}).`, en: `Soil balance calculated from the first recorded irrigation (${first}).` });
      for (let n = Math.max(1, day - BALANCE_DAYS, late > 3 ? late : 1), d = addDays(c.cycle.planted_on, n - 1); d < date; d = addDays(d, 1), n++) {
        const x = at(d), depth = rootDepth(s.crop, n), taw = totalAvailableWater(soil.fc, soil.wp, depth), e = (x.et0 ?? 0) * s.etFactor * kcOnDay(s.crop, n), raw = taw * adjustedP(s.crop.p, e);
        const ks = dr <= raw ? 1 : Math.max(0, (taw - dr) / (taw - raw)), rain = c.plot.system === 'open_field' ? x.rain ?? 0 : 0;
        if (c.plot.system === 'open_field' && x.rain == null) gaps++;
        dr = Math.min(taw, Math.max(0, dr + e * ks - rain - (applied.get(d) ?? 0)));
      }
      if (gaps) notes.push({ fr: `Pluie inconnue pour ${gaps} jour(s) : saisissez-la pour affiner la dose.`, en: `Rain unknown for ${gaps} day(s): enter it to refine the dose.` });
      const taw = totalAvailableWater(soil.fc, soil.wp, rootDepth(s.crop, day)), raw = taw * adjustedP(s.crop.p, etc), drip = ['drip', 'micro', null].includes(c.plot.irrigation);
      Object.assign(out, { deficit: dr, raw, taw });
      if (!drip && dr + etc < raw) return { ...out, status: 'wait', netMm: 0, grossMm: 0, m3: 0, lPerPlant: 0, minutes: 0 };
      // Drip refills a little every day; a large deficit is spread, so that one day never exceeds the easily available water.
      net = drip ? Math.min(dr + etc, Math.max(raw, etc)) : dr + etc;
    }
  }
  net *= 1 + adjustPct / 100;
  const given = applied.get(date) ?? 0;
  if (given) {
    net = net - given < 0.05 ? 0 : net - given; // less than 0.05 mm is rounding, not a need
    notes.push({ fr: 'L’arrosage déjà enregistré aujourd’hui est déduit.', en: 'Water already recorded today is deducted.' });
  }
  const gross = net / (s.efficiency / 100) / (1 - s.leaching) / (1 - s.drain / 100), m3 = s.area ? (gross * s.area) / 1000 : null, l = m3 != null && s.plants ? (m3 * 1000) / s.plants : null, p = c.cycle.plan;
  return { ...out, status: net > 0 ? 'apply' : 'wait', netMm: net, grossMm: gross, m3, lPerPlant: l, minutes: l != null && p?.emitter_lh && p.emitters_per_plant ? (60 * l) / (p.emitter_lh * p.emitters_per_plant) : null };
}

const zero = (): Amounts => ({ n: 0, p2o5: 0, k2o: 0, cao: 0, mgo: 0 });
/** kg of each element already applied on the plot since planting. */
export function appliedNutrients(c: Context, until: string, from = c.cycle.planted_on): Amounts {
  const out = zero();
  for (const r of c.records) {
    const d = r.recorded_at.slice(0, 10);
    if (r.type !== 'input' || r.status === 'rejected' || d < from || d > until) continue;
    for (const e of ELEMENTS) out[e] += ((r.data.quantity_kg ?? 0) * (r.data[`${e}_pct`] ?? 0)) / 100;
  }
  return out;
}
/** Trees: the yearly need starts again on each planting anniversary. */
const yearOffset = (s: Setup, day: number): number => (s.crop.stages || day < 1 ? 0 : Math.floor((day - 1) / 365) * 365);
export interface NutrientNeed { /** g per plant for today alone */ gPerPlant: MaybeAmounts; /** kg for the plot, today alone */ today: MaybeAmounts; /** kg planned since planting */ planned: MaybeAmounts; applied: Amounts; /** kg to apply now for the coming interval */ toApply: Amounts; interval: number; capped: boolean; /** true when the supplies before this season's first record are unknown */ unrecorded: boolean }
export function nutrientNeed(c: Context, date: string, adjust: Partial<Amounts> = {}): NutrientNeed {
  const s = setup(c.cycle, c.plot), age = dayNumber(c.cycle, date), offset = yearOffset(s, age), day = age - offset, ha = (s.area ?? 0) / 10_000, share = (d: number) => uptakeShare(c.cycle.crop, s.crop.stages, Math.min(d, s.length));
  const applied = appliedNutrients(c, date, addDays(c.cycle.planted_on, offset)), m = (f: (e: Element, r: number) => number): MaybeAmounts => Object.fromEntries(ELEMENTS.map((e) => [e, s.rates[e] == null || !ha ? null : f(e, s.rates[e]! * ha)])) as MaybeAmounts;
  const today = m((_, kg) => kg * (share(day) - share(day - 1))), planned = m((_, kg) => kg * share(day)), toApply = zero();
  let capped = false;
  // Supplies before the first record are unknown, not zero: catching them up could double a dose already given.
  const since = addDays(c.cycle.planted_on, offset), first = c.records.filter((r) => r.type === 'input' && r.status !== 'rejected').map((r) => r.recorded_at.slice(0, 10)).filter((d) => d >= since && d <= date).sort()[0];
  const begin = first ? dayNumber(c.cycle, first) - offset : day, unrecorded = begin > s.interval, start = unrecorded ? share(begin - 1) : 0;
  // Not before the planting day: the first application covers the first days.
  if (day >= 1 && day <= s.length) for (const e of ELEMENTS) {
    if (s.rates[e] == null || !ha) continue;
    const total = s.rates[e]! * ha, coming = total * (share(day + s.interval - 1) - share(day - 1)), want = Math.max(0, total * (share(day + s.interval - 1) - start) - applied[e]);
    // A delay is caught up gradually: a large dose at once burns roots and leaches.
    if (want > 2 * coming + 1e-9) capped = true;
    toApply[e] = Math.min(want, 2 * coming) * (1 + (adjust[e] ?? 0) / 100);
  }
  return { gPerPlant: s.plants ? (Object.fromEntries(ELEMENTS.map((e) => [e, today[e] == null ? null : (today[e]! * 1000) / s.plants!])) as MaybeAmounts) : { n: null, p2o5: null, k2o: null, cao: null, mgo: null }, today, planned, applied, toApply, interval: s.interval, capped, unrecorded };
}

export interface PlanRow { key: string; from: string; to: string; days: number; kc: number; et0: number | null; etcMm: number | null; rainMm: number | null; m3: number | null; lPerPlantDay: number | null; kg: MaybeAmounts; gPerPlantDay: MaybeAmounts }
/** Plan from planting to the end (trees: the current year), by growth stage or by week, from monthly mean weather. */
export function seasonPlan(c: Context, by: 'stage' | 'week' = 'stage', today = c.cycle.planted_on): PlanRow[] {
  const s = setup(c.cycle, c.plot), start = addDays(c.cycle.planted_on, yearOffset(s, dayNumber(c.cycle, today))), rows: PlanRow[] = [], ha = (s.area ?? 0) / 10_000, n = c.cycle.plan?.normals, share = (d: number) => uptakeShare(c.cycle.crop, s.crop.stages, d);
  const blocks: [string, number, number][] = [];
  if (by === 'week' || !s.crop.stages) for (let d = 1, i = 1; d <= s.length; d += by === 'week' ? 7 : 30, i++) blocks.push([String(i), d, Math.min(s.length, d + (by === 'week' ? 6 : 29))]);
  else { let d = 1; (['initial', 'development', 'mid', 'late'] as const).forEach((k, i) => { const len = s.crop.stages![i]; blocks.push([k, d, d + len - 1]); d += len; }); }
  const irrigated = c.plot.irrigation !== 'none';
  for (const [key, a, b] of blocks) {
    if (b < a) continue;
    let kc = 0, et0 = 0, etc = 0, rain = 0, net = 0;
    for (let d = a; d <= b; d++) {
      const m = Number(addDays(start, d - 1).slice(5, 7)) - 1, k = kcOnDay(s.crop, d), e = n?.et0[m] ?? 0, p = c.plot.system === 'open_field' ? n?.rain[m] ?? 0 : 0;
      kc += k; et0 += e; etc += e * s.etFactor * k; rain += p; net += Math.max(0, e * s.etFactor * k - p * 0.8);
    }
    // Mean rain is spread evenly and 80 % of it is counted: a planning figure, the daily balance uses real rain.
    const days = b - a + 1, gross = net / (s.efficiency / 100) / (1 - s.leaching) / (1 - s.drain / 100), m3 = n && s.area && irrigated ? (gross * s.area) / 1000 : null;
    const kg = Object.fromEntries(ELEMENTS.map((e) => [e, s.rates[e] == null || !ha ? null : s.rates[e]! * ha * (share(b) - share(a - 1))])) as MaybeAmounts;
    rows.push({
      key, from: addDays(start, a - 1), to: addDays(start, b - 1), days, kc: kc / days, et0: n ? et0 / days : null, etcMm: n ? etc : null, rainMm: n ? rain : null, m3,
      lPerPlantDay: m3 != null && s.plants ? (m3 * 1000) / s.plants / days : null, kg, gPerPlantDay: Object.fromEntries(ELEMENTS.map((e) => [e, kg[e] == null || !s.plants ? null : (kg[e]! * 1000) / s.plants / days])) as MaybeAmounts,
    });
  }
  return rows;
}
export const nutrientSource = (cropId: string): { source: string; generic: boolean; basis: string } | null => { const u = UPTAKE[cropId]; return u ? { source: u.source, generic: !!u.generic, basis: u.basis } : null; };
