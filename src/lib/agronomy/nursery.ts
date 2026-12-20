/**
 * Nursery (pépinière): from the seed to the plant ready for the field.
 * Pure functions, same inputs → same figures, each one checkable by hand.
 * Follows the nursery workbook and its variable dictionary: sheets
 * « Sémis », « observation », « Apports eau_engrais » and « Traitement ».
 *
 * Counting rule: Plants_vivants counts the plants still in the nursery on
 * the day. Plants sent to the field are recorded as transplants, so
 * alive + dead (cumulative) + transplanted ≤ germinated.
 */
import { addDays, daysBetween, type Message } from './dosing';

const m = (fr: string, en: string): Message => ({ fr, en });

// ── Reference values ──────────────────────────────────────────────────────
/**
 * Usual nursery durations for the crop (days after sowing), true leaves and
 * height at transplanting. Indicative ranges for tropical conditions, to be
 * replaced by the lot's own targets once the farm has its history.
 * minGermination: legal minimum germination of certified seed in the EU
 * (Directive 2002/55/EC annex II for vegetables, 66/402/EEC for cereals),
 * the usual benchmark of seed packets.
 */
export interface NurseryRef { emergence: [number, number]; ready: [number, number]; leaves: [number, number] | null; height: [number, number] | null; minGermination: number | null; approx?: boolean }
const r = (emergence: [number, number], ready: [number, number], leaves: [number, number] | null, height: [number, number] | null, minGermination: number | null, approx = false): NurseryRef =>
  ({ emergence, ready, leaves, height, minGermination, ...(approx ? { approx } : {}) });
export const NURSERY_REF: Record<string, NurseryRef> = {
  tomato: r([5, 10], [25, 35], [4, 6], [12, 20], 75),
  pepper: r([8, 14], [40, 55], [6, 8], [12, 18], 65),
  eggplant: r([7, 14], [35, 50], [4, 6], [12, 18], 65),
  cucumber: r([3, 7], [14, 21], [2, 3], [8, 15], 80),
  melon: r([4, 8], [18, 25], [2, 4], [8, 15], 75),
  watermelon: r([4, 8], [18, 25], [2, 4], [8, 15], 70),
  lettuce: r([3, 7], [25, 35], [4, 5], [6, 10], 75),
  cabbage: r([4, 8], [28, 42], [4, 6], [10, 15], 75),
  onion: r([7, 14], [42, 56], [3, 4], [15, 20], 70),
  okra: r([5, 10], [21, 28], [2, 4], [10, 15], null, true),
  maize: r([4, 8], [12, 18], [3, 4], [10, 20], 90, true),
  rice: r([3, 7], [18, 28], [4, 5], [15, 25], 80),
  banana: r([0, 0], [42, 60], [5, 6], [20, 30], null, true),
  oil_palm: r([7, 14], [300, 365], [12, 18], [80, 120], null, true),
  cocoa: r([10, 20], [120, 180], [10, 16], [40, 60], null, true),
  coffee: r([45, 60], [180, 270], [12, 16], [25, 40], null, true),
  rubber: r([7, 15], [240, 365], null, null, null, true),
  citrus: r([15, 30], [365, 540], null, [60, 100], null, true),
  mango: r([15, 25], [270, 365], null, null, null, true),
};
export const nurseryRef = (crop: string): NurseryRef | null => NURSERY_REF[crop] ?? null;

/** Usual ranges of a feeding solution for seedlings; outside them a warning is shown. */
export const SOLUTION = { phMin: 5.2, phMax: 6.8, ecMax: 2.5, gLMax: 2.5 } as const;
export const VIGOR: Record<number, Message> = { 1: m('Très faible', 'Very poor'), 2: m('Faible', 'Poor'), 3: m('Moyenne', 'Fair'), 4: m('Bonne', 'Good'), 5: m('Très bonne', 'Very good') };
export const ROOTS: Record<number, Message> = {
  1: m('Pas de racines visibles', 'No visible roots'), 2: m('Quelques racines', 'Few roots'), 3: m('Motte fragile', 'Root ball breaks'),
  4: m('Motte tient', 'Root ball holds'), 5: m('Motte bien formée, racines blanches', 'Firm root ball, white roots'),
};

// ── Types ─────────────────────────────────────────────────────────────────
export interface Lot {
  id: string; code: string; crop: string; variety: string; sown_on: string; seeds_sown: number; germinated: number | null; germination_counted_on: string | null;
  seed_cost: number | null; target_ready_on: string | null; target_leaves: number | null; status: string;
}
export interface Observation {
  id?: string; observed_on: string; alive: number; dead_cumulative: number; affected: number | null; height_cm: number | null; heights?: number[] | null;
  true_leaves: number | null; vigor: number | null; stem_mm?: number | null; root_score: number | null; temp_min?: number | null; temp_max?: number | null; rh_pct?: number | null; moisture?: string | null; symptoms?: string | null;
}
export interface Fertilizer { name: string; product_id: string | null; quantity: number; unit: 'g' | 'mL' }
export interface Input { id?: string; applied_on: string; kind: string; water_l: number | null; fertilizers: Fertilizer[]; ph: number | null; ec: number | null }
export type DoseUnit = 'mL/L' | 'g/L' | 'mL/10L' | 'g/10L' | 'mL' | 'g';
export const TREATMENT_UNITS: DoseUnit[] = ['mL/L', 'g/L', 'mL/10L', 'g/10L', 'mL', 'g'];
export interface Treatment { id?: string; code: string; treated_on: string; reason: string; product_id: string | null; product_name: string; category: string; dose: number; dose_unit: DoseUnit; volume_l: number | null }
export interface Transplant { id?: string; transplanted_on: string; plants: number; plot_id: string; cycle_id: string | null }
/** What the product register says, enough for quantities, prices and label checks. */
export interface ProductInfo {
  id: string; name: string; kind: string; unit: 'kg' | 'L'; density: number | null; price: number | null; crops: string[]; label_checked: boolean;
  dose_min: number | null; dose_max: number | null; dose_unit: string | null; max_applications: number | null; min_interval_days: number | null;
}

// ── Basic figures ─────────────────────────────────────────────────────────
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
/** Taux_de_germination = germinated ÷ sown × 100, and Non_germés = sown − germinated. */
export function germination(seeds: number, germinated: number | null): { rate: number | null; notGerminated: number | null } {
  if (germinated == null || !(seeds > 0)) return { rate: null, notGerminated: null };
  return { rate: (germinated / seeds) * 100, notGerminated: seeds - germinated };
}
/** Jours_depuis_semis: the day of sowing is day 0 (17/11 → 16/12 = 29). */
export const ageOn = (sownOn: string, day: string): number => daysBetween(sownOn, day);

/** Mean height and coefficient of variation (%) of the plants measured: the lower, the more even the lot. */
export function uniformity(heights: number[] | null | undefined): { n: number; mean: number; cv: number | null } | null {
  const h = (heights ?? []).filter((x) => Number.isFinite(x));
  if (!h.length) return null;
  const mean = h.reduce((a, b) => a + b, 0) / h.length;
  if (h.length < 2 || mean <= 0) return { n: h.length, mean, cv: null };
  const sd = Math.sqrt(h.reduce((a, b) => a + (b - mean) ** 2, 0) / (h.length - 1));
  return { n: h.length, mean, cv: (100 * sd) / mean };
}

/** Quantity of a product in its own register unit (kg or L), from g or mL. Null when the density is needed but unknown. */
export function inProductUnit(quantity: number, unit: 'g' | 'mL', p: Pick<ProductInfo, 'unit' | 'density'>): number | null {
  const base = quantity / 1000; // g → kg, mL → L
  if ((unit === 'g') === (p.unit === 'kg')) return base;
  if (!p.density) return null;
  return unit === 'g' ? base / p.density : base * p.density;
}
/** Grams of a fertilizer line (mL are converted with the product density). */
export function grams(f: Fertilizer, products: Map<string, ProductInfo>): number | null {
  if (f.unit === 'g') return f.quantity;
  const p = f.product_id ? products.get(f.product_id) : undefined;
  return p?.density ? f.quantity * p.density : null;
}
/** Concentration_totale_g_L = all fertilizer grams ÷ litres of water. `partial` when a liquid had no density. */
export function concentration(i: Pick<Input, 'water_l' | 'fertilizers'>, products: Map<string, ProductInfo>): { gL: number | null; partial: boolean } {
  if (!i.fertilizers.length || !i.water_l) return { gL: null, partial: false };
  const g = i.fertilizers.map((f) => grams(f, products)), known = g.filter((x): x is number => x != null);
  if (!known.length) return { gL: null, partial: true };
  return { gL: known.reduce((a, b) => a + b, 0) / i.water_l, partial: known.length < g.length };
}
/** Total product used by a treatment, in g or mL. Doses per litre need the volume. */
export function treatmentAmount(t: Pick<Treatment, 'dose' | 'dose_unit' | 'volume_l'>): { amount: number; unit: 'g' | 'mL' } | null {
  const unit = t.dose_unit.startsWith('g') ? 'g' : 'mL';
  if (t.dose_unit === 'g' || t.dose_unit === 'mL') return { amount: t.dose, unit };
  if (!t.volume_l) return null;
  return { amount: (t.dose * t.volume_l) / (t.dose_unit.endsWith('/10L') ? 10 : 1), unit };
}

const slope = (pts: [number, number][]): number | null => {
  if (pts.length < 2) return null;
  const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, my = pts.reduce((a, p) => a + p[1], 0) / n;
  const sxx = pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
  return sxx ? pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - my), 0) / sxx : null;
};
/** Growth speed over the last 21 days of observations (least squares): cm per day and leaves per day. */
export function growthRates(lot: Pick<Lot, 'sown_on'>, obs: Observation[]): { heightPerDay: number | null; leavesPerDay: number | null } {
  const s = sortObs(obs), last = s.at(-1);
  if (!last) return { heightPerDay: null, leavesPerDay: null };
  const recent = s.filter((o) => daysBetween(o.observed_on, last.observed_on) <= 21);
  const pts = (k: 'height_cm' | 'true_leaves') => recent.filter((o) => o[k] != null).map((o): [number, number] => [ageOn(lot.sown_on, o.observed_on), o[k]!]);
  const h = pts('height_cm'), l = pts('true_leaves');
  const span = (p: [number, number][]) => (p.length ? p.at(-1)![0] - p[0][0] : 0);
  return { heightPerDay: span(h) > 0 ? slope(h) : null, leavesPerDay: span(l) > 0 ? slope(l) : null };
}
export const sortObs = <T extends { observed_on: string }>(o: T[]): T[] => [...o].sort((a, b) => (a.observed_on < b.observed_on ? -1 : a.observed_on > b.observed_on ? 1 : 0));
const transplantedBy = (t: Transplant[], day: string, strict = false) => t.filter((x) => (strict ? x.transplanted_on < day : x.transplanted_on <= day)).reduce((a, x) => a + x.plants, 0);

// ── Checks before saving ──────────────────────────────────────────────────
export interface Check { errors: Message[]; warnings: Message[] }
/**
 * Refuses impossible figures, warns about unlikely ones. `others` are the
 * lot's other observations (the one being edited is left out by id).
 */
export function checkObservation(lot: Lot, o: Observation, others: Observation[], transplants: Transplant[], today: string): Check {
  const errors: Message[] = [], warnings: Message[] = [];
  const rest = sortObs(others.filter((x) => !o.id || x.id !== o.id)), before = rest.filter((x) => x.observed_on <= o.observed_on).at(-1), after = rest.find((x) => x.observed_on > o.observed_on);
  if (o.observed_on < lot.sown_on) errors.push(m('La date d’observation précède la date de semis.', 'The observation date is before the sowing date.'));
  if (o.observed_on > today) errors.push(m('La date d’observation est dans le futur.', 'The observation date is in the future.'));
  if (o.affected != null && o.affected > o.alive) errors.push(m('Plus de plants atteints que de plants vivants.', 'More affected plants than living plants.'));
  if (before && o.dead_cumulative < before.dead_cumulative) errors.push(m(`Le cumul des morts ne peut pas baisser : ${before.dead_cumulative} au ${before.observed_on}.`, `The cumulative dead count cannot go down: ${before.dead_cumulative} on ${before.observed_on}.`));
  if (after && o.dead_cumulative > after.dead_cumulative) errors.push(m(`Le cumul des morts dépasse celui de l’observation suivante (${after.dead_cumulative} au ${after.observed_on}).`, `The cumulative dead count is above the next observation (${after.dead_cumulative} on ${after.observed_on}).`));
  const out = transplantedBy(transplants, o.observed_on, true), counted = o.alive + o.dead_cumulative + out;
  if (counted > lot.seeds_sown) errors.push(m(`Vivants + morts${out ? ' + repiqués' : ''} (${counted}) dépassent les graines semées (${lot.seeds_sown}).`, `Alive + dead${out ? ' + transplanted' : ''} (${counted}) exceed the seeds sown (${lot.seeds_sown}).`));
  else if (lot.germinated != null && counted > lot.germinated) errors.push(m(`Vivants + morts${out ? ' + repiqués' : ''} (${counted}) dépassent les plants germés (${lot.germinated}). Corrigez d’abord le comptage de germination du lot.`, `Alive + dead${out ? ' + transplanted' : ''} (${counted}) exceed the germinated plants (${lot.germinated}). Correct the lot’s germination count first.`));
  else if (lot.germinated != null && counted < lot.germinated) warnings.push(m(`${lot.germinated - counted} plant(s) germé(s) ne sont ni vivants, ni morts${out ? ', ni repiqués' : ''} : vérifiez le comptage.`, `${lot.germinated - counted} germinated plant(s) are neither alive, dead${out ? ' nor transplanted' : ''}: check the count.`));
  if (lot.germinated == null) warnings.push(m('Le nombre de plants germés du lot n’est pas encore saisi.', 'The lot’s germinated count is not entered yet.'));
  if (before) {
    const outBetween = transplantedBy(transplants, o.observed_on, true) - transplantedBy(transplants, before.observed_on, true);
    if (o.alive > before.alive - outBetween) warnings.push(m(`Plus de plants vivants qu’à l’observation précédente (${before.alive - outBetween}) : recomptage ?`, `More living plants than at the previous observation (${before.alive - outBetween}): recount?`));
    if (o.height_cm != null && before.height_cm != null && o.height_cm < before.height_cm * 0.85) warnings.push(m(`Hauteur en baisse (${before.height_cm} → ${o.height_cm} cm) : vérifiez la méthode de mesure.`, `Height went down (${before.height_cm} → ${o.height_cm} cm): check the measuring method.`));
    if (o.true_leaves != null && before.true_leaves != null && o.true_leaves < before.true_leaves - 0.5) warnings.push(m('Moins de feuilles vraies qu’avant : ne comptez pas les cotylédons.', 'Fewer true leaves than before: do not count the cotyledons.'));
  }
  if (o.heights?.length && o.height_cm != null) {
    const u = uniformity(o.heights)!;
    if (Math.abs(u.mean - o.height_cm) > 0.05 * Math.max(1, u.mean)) warnings.push(m(`La hauteur moyenne saisie (${o.height_cm}) diffère de la moyenne des plants mesurés (${round(u.mean)}).`, `The mean height entered (${o.height_cm}) differs from the mean of the measured plants (${round(u.mean)}).`));
  }
  if (o.temp_max != null && o.temp_max >= 35) warnings.push(m(`Température maximale ${o.temp_max} °C : stress thermique des plants.`, `Maximum temperature ${o.temp_max} °C: heat stress.`));
  if (o.temp_min != null && o.temp_min <= 10) warnings.push(m(`Température minimale ${o.temp_min} °C : croissance bloquée.`, `Minimum temperature ${o.temp_min} °C: growth stops.`));
  return { errors, warnings };
}

export function checkInput(lot: Pick<Lot, 'sown_on'>, i: Input, products: Map<string, ProductInfo>, today: string): Check {
  const errors: Message[] = [], warnings: Message[] = [], ferts = i.fertilizers.length;
  if (i.applied_on < lot.sown_on) errors.push(m('La date de l’apport précède la date de semis.', 'The date is before the sowing date.'));
  if (i.applied_on > today) errors.push(m('La date de l’apport est dans le futur.', 'The date is in the future.'));
  if (i.kind === 'irrigation' && ferts) errors.push(m('Une irrigation simple ne contient pas d’engrais : choisissez Fertigation.', 'Plain irrigation has no fertilizer: choose Fertigation.'));
  if (i.kind === 'irrigation' && !i.water_l) errors.push(m('Indiquez le volume d’eau.', 'Enter the water volume.'));
  if (i.kind === 'fertigation' && (!i.water_l || !ferts)) errors.push(m('Une fertigation demande un volume d’eau et au moins un engrais.', 'Fertigation needs a water volume and at least one fertilizer.'));
  if (i.kind === 'fertilizer' && !ferts) errors.push(m('Indiquez au moins un engrais.', 'Enter at least one fertilizer.'));
  for (const f of i.fertilizers) {
    const p = f.product_id ? products.get(f.product_id) : undefined;
    if (f.product_id && !p) errors.push(m(`Produit introuvable : ${f.name}.`, `Product not found: ${f.name}.`));
    if (p && f.unit === 'mL' && !p.density && p.unit === 'kg') warnings.push(m(`${p.name} est enregistré en kg : une quantité en mL ne peut pas sortir du stock sans densité.`, `${p.name} is kept in kg: a quantity in mL cannot leave the stock without a density.`));
    if (p && p.kind !== 'fertilizer' && p.kind !== 'biostimulant' && p.kind !== 'amendment') warnings.push(m(`${p.name} n’est pas un engrais dans le registre.`, `${p.name} is not a fertilizer in the register.`));
  }
  const c = concentration(i, products);
  if (c.partial) warnings.push(m('Concentration incomplète : un engrais liquide n’a pas de densité dans le registre.', 'Concentration incomplete: a liquid fertilizer has no density in the register.'));
  if (c.gL != null && c.gL > SOLUTION.gLMax) warnings.push(m(`Concentration ${round(c.gL)} g/L : au-dessus des solutions usuelles pour plants (${SOLUTION.gLMax} g/L), risque de brûlure.`, `Concentration ${round(c.gL)} g/L: above usual seedling solutions (${SOLUTION.gLMax} g/L), burn risk.`));
  if (i.ph != null && (i.ph < SOLUTION.phMin || i.ph > SOLUTION.phMax)) warnings.push(m(`pH ${i.ph} hors de la plage usuelle ${SOLUTION.phMin}–${SOLUTION.phMax}.`, `pH ${i.ph} outside the usual range ${SOLUTION.phMin}–${SOLUTION.phMax}.`));
  if (i.ec != null && i.ec > SOLUTION.ecMax) warnings.push(m(`EC ${i.ec} mS/cm : au-dessus de ${SOLUTION.ecMax} mS/cm, trop salé pour des plants.`, `EC ${i.ec} mS/cm: above ${SOLUTION.ecMax} mS/cm, too salty for seedlings.`));
  if (ferts && i.kind === 'fertigation' && i.ec == null) warnings.push(m('Mesurez l’EC de la solution : c’est le seul contrôle de la dose réelle.', 'Measure the solution EC: it is the only check of the real dose.'));
  return { errors, warnings };
}

/** Nursery dose in the label's per-hectolitre unit, when both are comparable. */
export function doseInLabelUnit(dose: number, unit: DoseUnit, labelUnit: string | null): number | null {
  const perL = unit === 'mL/L' || unit === 'g/L' ? dose : unit === 'mL/10L' || unit === 'g/10L' ? dose / 10 : null;
  if (perL == null || !labelUnit) return null;
  const liquid = unit.startsWith('mL');
  const factor: Record<string, [boolean, number]> = { 'mL/hL': [true, 100], 'L/hL': [true, 0.1], 'g/hL': [false, 100], 'kg/hL': [false, 0.1] };
  const f = factor[labelUnit];
  return f && f[0] === liquid ? perL * f[1] : null;
}
/** Label checks of a crop protection treatment. Never blocks a record of what was done: it warns. */
export function checkTreatment(lot: Pick<Lot, 'crop' | 'sown_on'>, t: Treatment, product: ProductInfo | null, past: Treatment[], today: string): Check {
  const errors: Message[] = [], warnings: Message[] = [];
  if (t.treated_on < lot.sown_on) errors.push(m('La date du traitement précède la date de semis.', 'The treatment date is before the sowing date.'));
  if (t.treated_on > today) errors.push(m('La date du traitement est dans le futur.', 'The treatment date is in the future.'));
  if (/\/(10)?L$/.test(t.dose_unit) && !t.volume_l) errors.push(m('Une dose par litre demande le volume de bouillie.', 'A dose per litre needs the spray volume.'));
  if (t.product_id && !product) errors.push(m('Produit introuvable dans le registre.', 'Product not found in the register.'));
  if (product) {
    if (!['phyto', 'biocontrol', 'biostimulant', 'other'].includes(product.kind)) warnings.push(m(`${product.name} n’est pas un produit de protection dans le registre.`, `${product.name} is not a crop protection product in the register.`));
    if (!product.label_checked) warnings.push(m('Fiche produit non vérifiée sur l’étiquette.', 'Product sheet not checked against the label.'));
    if (product.crops.length && !product.crops.includes(lot.crop)) warnings.push(m('Culture absente de l’étiquette du produit.', 'Crop not on the product label.'));
    if ((t.dose_unit.startsWith('g')) !== (product.unit === 'kg')) warnings.push(m(`Unité de dose (${t.dose_unit}) différente de celle du produit (${product.unit}).`, `Dose unit (${t.dose_unit}) differs from the product (${product.unit}).`));
    const label = doseInLabelUnit(t.dose, t.dose_unit, product.dose_unit);
    if (label != null && product.dose_max != null && label > product.dose_max * 1.0001) warnings.push(m(`Dose au-dessus de l’étiquette : ${round(label, 3)} ${product.dose_unit} pour ${product.dose_max} au maximum.`, `Dose above the label: ${round(label, 3)} ${product.dose_unit} for at most ${product.dose_max}.`));
    const same = past.filter((p) => p.product_id === product.id && (!t.id || p.id !== t.id) && p.treated_on <= t.treated_on);
    if (product.max_applications != null && same.length >= product.max_applications) warnings.push(m(`Déjà ${same.length} application(s) : l’étiquette en autorise ${product.max_applications}.`, `Already ${same.length} application(s): the label allows ${product.max_applications}.`));
    const last = same.map((p) => p.treated_on).sort().at(-1);
    if (last && product.min_interval_days != null && daysBetween(last, t.treated_on) < product.min_interval_days) warnings.push(m(`Seulement ${daysBetween(last, t.treated_on)} jour(s) depuis la dernière application (minimum ${product.min_interval_days}).`, `Only ${daysBetween(last, t.treated_on)} day(s) since the last application (minimum ${product.min_interval_days}).`));
  }
  return { errors, warnings };
}

/** Plants that can still leave the nursery on a day. Null when nothing was counted yet. */
export function available(lot: Pick<Lot, 'germinated'>, obs: Observation[], transplants: Transplant[], day: string, ignore?: string): number | null {
  const t = transplants.filter((x) => !ignore || x.id !== ignore), last = sortObs(obs).filter((o) => o.observed_on <= day).at(-1);
  if (last) return last.alive - t.filter((x) => x.transplanted_on >= last.observed_on && x.transplanted_on <= day).reduce((a, x) => a + x.plants, 0);
  return lot.germinated == null ? null : lot.germinated - transplantedBy(t, day);
}

// ── Treatment follow-up ───────────────────────────────────────────────────
export interface Efficacy { before: { day: string; pct: number } | null; after: { day: string; pct: number } | null; reductionPct: number | null; verdict: 'better' | 'same' | 'worse' | 'unknown' }
/**
 * Share of affected plants just before (≤ 7 days) and after (3 to 21 days)
 * the treatment, and the reduction (before − after) ÷ before.
 */
export function efficacy(t: Pick<Treatment, 'treated_on'>, obs: Observation[]): Efficacy {
  const pct = (o: Observation) => (o.affected != null && o.alive > 0 ? (100 * o.affected) / o.alive : null);
  const s = sortObs(obs).filter((o) => pct(o) != null);
  const b = s.filter((o) => o.observed_on <= t.treated_on && daysBetween(o.observed_on, t.treated_on) <= 7).at(-1);
  const a = s.find((o) => daysBetween(t.treated_on, o.observed_on) >= 3 && daysBetween(t.treated_on, o.observed_on) <= 21);
  const before = b ? { day: b.observed_on, pct: pct(b)! } : null, after = a ? { day: a.observed_on, pct: pct(a)! } : null;
  if (!before || !after) return { before, after, reductionPct: null, verdict: 'unknown' };
  const diff = before.pct - after.pct;
  return { before, after, reductionPct: before.pct > 0 ? (100 * diff) / before.pct : null, verdict: Math.abs(diff) < 1 ? 'same' : diff > 0 ? 'better' : 'worse' };
}

// ── Readiness for transplanting ───────────────────────────────────────────
export interface Criterion { key: 'age' | 'leaves' | 'vigor' | 'roots' | 'health' | 'fresh'; ok: boolean | null; label: Message }
export interface Readiness { ready: boolean; score: number; criteria: Criterion[]; targetDay: number | null; targetLeaves: number | null; forecast: string | null }
export function readiness(lot: Lot, obs: Observation[], day: string): Readiness {
  const ref = nurseryRef(lot.crop), last = sortObs(obs).filter((o) => o.observed_on <= day).at(-1), age = ageOn(lot.sown_on, day);
  const targetDay = lot.target_ready_on ? ageOn(lot.sown_on, lot.target_ready_on) : ref?.ready[0] ?? null;
  const targetLeaves = lot.target_leaves ?? ref?.leaves?.[0] ?? null;
  const c = (key: Criterion['key'], ok: boolean | null, fr: string, en: string): Criterion => ({ key, ok, label: m(fr, en) });
  const affectedPct = last && last.affected != null && last.alive > 0 ? (100 * last.affected) / last.alive : null;
  const criteria = [
    c('age', targetDay == null ? null : age >= targetDay, `Âge ${age} j${targetDay != null ? ` (cible ${targetDay} j)` : ''}`, `Age ${age} d${targetDay != null ? ` (target ${targetDay} d)` : ''}`),
    c('leaves', last?.true_leaves == null || targetLeaves == null ? null : last.true_leaves >= targetLeaves, `Feuilles vraies ${last?.true_leaves ?? '–'}${targetLeaves != null ? ` (cible ${targetLeaves})` : ''}`, `True leaves ${last?.true_leaves ?? '–'}${targetLeaves != null ? ` (target ${targetLeaves})` : ''}`),
    c('vigor', last?.vigor == null ? null : last.vigor >= 3, `Vigueur ${last?.vigor ?? '–'}/5 (3 au moins)`, `Vigour ${last?.vigor ?? '–'}/5 (at least 3)`),
    c('roots', last?.root_score == null ? null : last.root_score >= 4, `Motte ${last?.root_score ?? '–'}/5 (4 au moins)`, `Root ball ${last?.root_score ?? '–'}/5 (at least 4)`),
    c('health', affectedPct == null ? null : affectedPct <= 5, `Plants atteints ${affectedPct == null ? '–' : round(affectedPct, 1) + ' %'} (5 % au plus)`, `Affected plants ${affectedPct == null ? '–' : round(affectedPct, 1) + ' %'} (5 % at most)`),
    c('fresh', last ? daysBetween(last.observed_on, day) <= 3 : false, last ? `Dernière observation il y a ${daysBetween(last.observed_on, day)} j (3 j au plus)` : 'Aucune observation', last ? `Last observation ${daysBetween(last.observed_on, day)} d ago (3 d at most)` : 'No observation'),
  ];
  const known = criteria.filter((x) => x.ok != null), okCount = known.filter((x) => x.ok).length;
  // Age, a recent visit and, when the crop has a leaf target, the leaves must be measured and reached.
  const ok = (k: Criterion['key']) => criteria.find((x) => x.key === k)!.ok;
  const ready = ok('age') === true && ok('fresh') === true && (targetLeaves == null || ok('leaves') === true) && known.every((x) => x.ok);
  // Expected day the target leaf count is reached, at the lot's real speed.
  let forecast: string | null = null;
  const rate = growthRates(lot, obs.filter((o) => o.observed_on <= day)).leavesPerDay;
  if (last?.true_leaves != null && targetLeaves != null && rate && rate > 0) forecast = last.true_leaves >= targetLeaves ? last.observed_on : addDays(last.observed_on, Math.ceil((targetLeaves - last.true_leaves) / rate));
  if (targetDay != null && forecast && forecast < addDays(lot.sown_on, targetDay)) forecast = addDays(lot.sown_on, targetDay);
  return { ready, score: known.length ? okCount / known.length : 0, criteria, targetDay, targetLeaves, forecast };
}

// ── Lot summary ───────────────────────────────────────────────────────────
export type Phase = 'germination' | 'growth' | 'ready' | 'overdue' | 'transplanted' | 'closed' | 'discarded';
export interface Alert { level: 'high' | 'medium' | 'info'; text: Message }
export interface Summary {
  age: number; germinationRate: number | null; notGerminated: number | null; alive: number | null; dead: number | null; affectedPct: number | null; transplanted: number; remaining: number | null;
  survivalPct: number | null; mortalityPct: number | null; height: number | null; leaves: number | null; vigor: number | null; cv: number | null; heightPerDay: number | null; leavesPerDay: number | null;
  waterL: number; fertilizerG: number | null; treatments: number; lastObservation: string | null; phase: Phase; readiness: Readiness;
  cost: { seed: number | null; inputs: number | null; total: number | null; perPlant: number | null; missingPrices: boolean };
  alerts: Alert[];
}
export function summarize(lot: Lot, obs: Observation[], inputs: Input[], treatments: Treatment[], transplants: Transplant[], products: Map<string, ProductInfo>, day: string): Summary {
  const s = sortObs(obs).filter((o) => o.observed_on <= day), last = s.at(-1), prev = s.at(-2), ref = nurseryRef(lot.crop), age = ageOn(lot.sown_on, day);
  const t = transplants.filter((x) => x.transplanted_on <= day), transplanted = t.reduce((a, x) => a + x.plants, 0);
  const g = germination(lot.seeds_sown, lot.germinated), remaining = available(lot, s, t, day);
  const producedBy = (o: Observation) => o.alive + transplantedBy(t, o.observed_on, true);
  const survivalPct = last && lot.germinated ? (100 * producedBy(last)) / lot.germinated : null;
  const affectedPct = last?.affected != null && last.alive > 0 ? (100 * last.affected) / last.alive : null;
  const rates = growthRates(lot, s), ready = readiness(lot, s, day);

  // Inputs and their cost (register prices are per kg or per L).
  const ins = inputs.filter((i) => i.applied_on <= day), trs = treatments.filter((x) => x.treated_on <= day);
  let inputCost = 0, missingPrices = false, fertG: number | null = 0;
  const addCost = (productId: string | null, q: number | null, unit: 'g' | 'mL') => {
    const p = productId ? products.get(productId) : undefined;
    const qty = p && q != null ? inProductUnit(q, unit, p) : null;
    if (p?.price != null && qty != null) inputCost += qty * p.price; else missingPrices = true;
  };
  for (const i of ins) for (const f of i.fertilizers) { const gr = grams(f, products); fertG = fertG == null || gr == null ? null : fertG + gr; addCost(f.product_id, f.quantity, f.unit); }
  for (const x of trs) { const a = treatmentAmount(x); addCost(x.product_id, a?.amount ?? null, a?.unit ?? 'mL'); }
  const produced = (remaining ?? 0) + transplanted, total = lot.seed_cost == null ? null : lot.seed_cost + inputCost;

  let phase: Phase;
  if (lot.status === 'discarded') phase = 'discarded';
  else if (lot.status === 'closed') phase = transplanted ? 'transplanted' : 'closed';
  else if (lot.germinated == null && !last) phase = 'germination';
  else if (ready.ready) phase = 'ready';
  else if (remaining !== 0 && age > (ready.targetDay != null ? Math.max(ready.targetDay, ref?.ready[1] ?? 0) : ref?.ready[1] ?? Infinity) + 7) phase = 'overdue';
  else if (remaining === 0 && transplanted) phase = 'transplanted';
  else phase = 'growth';

  const alerts: Alert[] = [];
  const A = (level: Alert['level'], fr: string, en: string) => alerts.push({ level, text: m(fr, en) });
  const active = lot.status === 'active' && remaining !== 0;
  if (g.rate != null && ref?.minGermination != null && g.rate < ref.minGermination) A('high', `Germination ${round(g.rate, 1)} % : sous le minimum des semences certifiées (${ref.minGermination} %). Gardez le sachet et le n° de lot pour une réclamation au fournisseur.`, `Germination ${round(g.rate, 1)} %: below the certified seed minimum (${ref.minGermination} %). Keep the packet and lot number for a claim to the supplier.`);
  if (active && lot.germinated == null && ref && age > ref.emergence[1] + 3) A('medium', `Jour ${age} : comptez les plants germés (levée attendue entre ${ref.emergence[0]} et ${ref.emergence[1]} jours).`, `Day ${age}: count the germinated plants (emergence expected between ${ref.emergence[0]} and ${ref.emergence[1]} days).`);
  if (active && (last ? daysBetween(last.observed_on, day) : age) > 4) A('medium', last ? `Aucune observation depuis ${daysBetween(last.observed_on, day)} jours.` : 'Aucune observation depuis le semis.', last ? `No observation for ${daysBetween(last.observed_on, day)} days.` : 'No observation since sowing.');
  if (last && prev && lot.germinated) {
    const died = last.dead_cumulative - prev.dead_cumulative, pct = (100 * died) / lot.germinated;
    if (pct >= 5) A('high', `${died} plants morts entre le ${prev.observed_on} et le ${last.observed_on} (${round(pct, 1)} % du lot) : cherchez la cause (fonte des semis, arrosage, chaleur).`, `${died} plants died between ${prev.observed_on} and ${last.observed_on} (${round(pct, 1)} % of the lot): find the cause (damping-off, watering, heat).`);
  }
  if (affectedPct != null && affectedPct > 5) {
    const before = prev?.affected != null && prev.alive > 0 ? (100 * prev.affected) / prev.alive : null;
    A(before != null && affectedPct > before ? 'high' : 'medium', `${round(affectedPct, 1)} % des plants atteints${before != null && affectedPct > before ? ` (en hausse, ${round(before, 1)} % avant)` : ''}${last?.symptoms ? ` : ${last.symptoms}` : ''}.`, `${round(affectedPct, 1)} % of plants affected${before != null && affectedPct > before ? ` (rising, ${round(before, 1)} % before)` : ''}${last?.symptoms ? `: ${last.symptoms}` : ''}.`);
  }
  if (last && prev && last.height_cm != null && prev.height_cm != null && daysBetween(prev.observed_on, last.observed_on) >= 5 && last.height_cm <= prev.height_cm && phase === 'growth') A('medium', `Croissance arrêtée : ${prev.height_cm} → ${last.height_cm} cm en ${daysBetween(prev.observed_on, last.observed_on)} jours.`, `Growth has stopped: ${prev.height_cm} → ${last.height_cm} cm in ${daysBetween(prev.observed_on, last.observed_on)} days.`);
  if (last?.vigor != null && last.vigor <= 2) A('medium', `Vigueur ${last.vigor}/5 à la dernière observation.`, `Vigour ${last.vigor}/5 at the last observation.`);
  const u = uniformity(last?.heights);
  if (u?.cv != null && u.cv > 25) A('info', `Lot hétérogène : coefficient de variation des hauteurs ${round(u.cv, 0)} %. Triez les plants avant le repiquage.`, `Uneven lot: height coefficient of variation ${round(u.cv, 0)} %. Grade the plants before transplanting.`);
  for (const x of trs) { const e = efficacy(x, s); if (e.verdict === 'worse') A('high', `Traitement ${x.code} (${x.product_name}) : plants atteints en hausse après l’application (${round(e.before!.pct, 1)} → ${round(e.after!.pct, 1)} %).`, `Treatment ${x.code} (${x.product_name}): affected plants rising after it (${round(e.before!.pct, 1)} → ${round(e.after!.pct, 1)} %).`); }
  if (phase === 'overdue') A('high', `Plants trop âgés (${age} jours) : repiquez au plus vite, le stress au repiquage augmente.`, `Plants are too old (${age} days): transplant soon, transplant shock increases.`);
  if (phase === 'ready') A('info', 'Lot prêt à repiquer selon tous les critères mesurés.', 'Lot ready to transplant on every measured criterion.');
  if (last?.moisture === 'dry') A('medium', 'Substrat sec à la dernière observation.', 'Substrate dry at the last observation.');
  if (last?.moisture === 'wet') A('medium', 'Substrat détrempé : risque de fonte des semis.', 'Substrate waterlogged: damping-off risk.');

  return {
    age, germinationRate: g.rate, notGerminated: g.notGerminated, alive: last?.alive ?? null, dead: last?.dead_cumulative ?? null, affectedPct, transplanted, remaining,
    survivalPct, mortalityPct: last && lot.germinated ? (100 * last.dead_cumulative) / lot.germinated : null,
    height: last?.height_cm ?? null, leaves: last?.true_leaves ?? null, vigor: last?.vigor ?? null, cv: u?.cv ?? null, heightPerDay: rates.heightPerDay, leavesPerDay: rates.leavesPerDay,
    waterL: ins.reduce((a, i) => a + (i.water_l ?? 0), 0), fertilizerG: fertG, treatments: trs.length, lastObservation: last?.observed_on ?? null, phase, readiness: ready,
    cost: { seed: lot.seed_cost, inputs: ins.length || trs.length ? inputCost : 0, total, perPlant: total != null && produced > 0 ? total / produced : null, missingPrices },
    alerts: alerts.sort((a, b) => ['high', 'medium', 'info'].indexOf(a.level) - ['high', 'medium', 'info'].indexOf(b.level)),
  };
}

// ── Planning: how many seeds, and when ────────────────────────────────────
export interface SowingPlan { seeds: number; sowOn: string | null; germinationPct: number; survivalPct: number; plantsExpected: number }
/**
 * Seeds to sow so that `plants` reach the field: plants ÷ (germination ×
 * survival) plus a safety margin, rounded up. Sowing day = transplant day −
 * nursery days.
 */
export function sowingPlan(o: { plants: number; germinationPct: number; survivalPct: number; safetyPct: number; transplantOn: string | null; nurseryDays: number | null }): SowingPlan | null {
  if (!(o.plants > 0) || !(o.germinationPct > 0) || !(o.survivalPct > 0) || o.germinationPct > 100 || o.survivalPct > 100 || o.safetyPct < 0) return null;
  const k = (o.germinationPct / 100) * (o.survivalPct / 100), seeds = Math.ceil(((o.plants / k) * (1 + o.safetyPct / 100)) - 1e-9);
  return { seeds, sowOn: o.transplantOn && o.nurseryDays != null ? addDays(o.transplantOn, -o.nurseryDays) : null, germinationPct: o.germinationPct, survivalPct: o.survivalPct, plantsExpected: Math.floor(seeds * k + 1e-9) };
}

// ── Comparison of lots ────────────────────────────────────────────────────
export interface LotResult { lot: Lot & { seed_origin?: string | null; substrate?: string | null; container?: string | null }; summary: Summary; daysInNursery: number | null; yieldTha: number | null }
export interface Group { key: string; lots: number; germination: number | null; survival: number | null; days: number | null; costPerPlant: number | null; yieldTha: number | null }
const mean = (xs: (number | null)[]): number | null => { const v = xs.filter((x): x is number => x != null && Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
/** Averages by variety, seed origin, substrate or container: which choice gives the best plants. */
export function compare(results: LotResult[], by: 'variety' | 'seed_origin' | 'substrate' | 'container' | 'crop'): Group[] {
  const groups = new Map<string, LotResult[]>();
  for (const x of results) { const k = String((x.lot as any)[by] ?? '').trim() || '—'; groups.set(k, [...(groups.get(k) ?? []), x]); }
  return [...groups].map(([key, xs]) => ({
    key, lots: xs.length, germination: mean(xs.map((x) => x.summary.germinationRate)), survival: mean(xs.map((x) => x.summary.survivalPct)),
    days: mean(xs.map((x) => x.daysInNursery)), costPerPlant: mean(xs.map((x) => x.summary.cost.perPlant)), yieldTha: mean(xs.map((x) => x.yieldTha)),
  })).sort((a, b) => (b.germination ?? -1) * (b.survival ?? 100) - (a.germination ?? -1) * (a.survival ?? 100) || a.key.localeCompare(b.key));
}

// ── Codes ─────────────────────────────────────────────────────────────────
/** Next code in a series: PEP-2026-C001-ANI + 002, or TRT-2026- + 003. */
export function nextCode(prefix: string, used: string[], width = 3): string {
  const re = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\d+)$`, 'i');
  const n = used.map((c) => c.match(re)?.[1]).filter(Boolean).map(Number);
  return `${prefix}${String((n.length ? Math.max(...n) : 0) + 1).padStart(width, '0')}`;
}
/** Three letters of the variety for lot codes: "Anita F1" → ANI, "Cobra 26" → COB. */
export const varietyTag = (variety: string): string => (variety.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z]/g, '') + 'XXX').slice(0, 3);
