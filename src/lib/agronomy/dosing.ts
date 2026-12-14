/**
 * Exact quantities for inputs, and the checks every treatment must pass.
 * Doses always come from the registered product label, never from the AI.
 */
import { ELEMENTS, type Amounts, type Element } from './uptake';

export const DOSE_UNITS = ['L/ha', 'mL/ha', 'kg/ha', 'g/ha', 'L/hL', 'mL/hL', 'kg/hL', 'g/hL'] as const;
export type DoseUnit = (typeof DOSE_UNITS)[number];
export interface Product {
  id: string; name: string; kind: 'fertilizer' | 'phyto' | 'biocontrol' | 'biostimulant' | 'amendment' | 'other'; unit: 'kg' | 'L'; density: number | null;
  n: number | null; p2o5: number | null; k2o: number | null; cao: number | null; mgo: number | null;
  active: string | null; moa_group: string | null; registration: string | null; crops: string[]; targets: string | null;
  dose_min: number | null; dose_max: number | null; dose_unit: DoseUnit | null; spray_l_ha: number | null;
  phi_days: number | null; reentry_h: number | null; max_applications: number | null; min_interval_days: number | null;
  price: number | null; label_checked: boolean; active_status: boolean; notes: string | null;
}
export interface Message { fr: string; en: string }
const DAY = 86_400_000;
export const addDays = (iso: string, n: number): string => new Date(Date.parse(iso.slice(0, 10)) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a: string, b: string): number => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / DAY);

export interface Quantity { /** In the product's unit (kg or L). */ total: number; perHa: number; waterL: number | null; perTank: number | null; tanks: number | null }
/** Amount of product for an area. Concentration doses (per hL) need the spray volume. */
export function quantity(dose: number, unit: DoseUnit, areaM2: number, sprayLHa: number | null, tankL: number | null = null): Quantity | null {
  if (!(dose >= 0) || !(areaM2 > 0)) return null;
  const ha = areaM2 / 10_000, [mass, per] = unit.split('/') as [string, 'ha' | 'hL'], base = dose * (mass === 'mL' || mass === 'g' ? 0.001 : 1);
  if (per === 'hL' && !(sprayLHa! > 0)) return null;
  const perHa = per === 'ha' ? base : (base * sprayLHa!) / 100, total = perHa * ha, waterL = sprayLHa ? sprayLHa * ha : null;
  return { total, perHa, waterL, perTank: waterL && tankL ? (total * Math.min(tankL, waterL)) / waterL : null, tanks: waterL && tankL ? Math.ceil(waterL / tankL - 1e-9) : null };
}
/** True when the dose unit measures the same thing as the product's unit. */
export const unitMatches = (p: Pick<Product, 'unit'>, u: DoseUnit): boolean => (p.unit === 'kg' ? /^(kg|g)\//.test(u) : /^(L|mL)\//.test(u));

export type Strength = 'low' | 'middle' | 'high';
/** Dose inside the label range. */
export const labelDose = (p: Pick<Product, 'dose_min' | 'dose_max'>, s: Strength): number | null => {
  const lo = p.dose_min ?? p.dose_max, hi = p.dose_max ?? p.dose_min;
  return lo == null || hi == null ? null : s === 'low' ? lo : s === 'high' ? hi : (lo + hi) / 2;
};

export interface PastTreatment { product: string; day: string; moa_group: string | null }
export interface TreatmentInput { product: Product; crop: string; day: string; dose: number; sprayLHa: number | null; areaM2: number; /** First planned harvest day. */ harvestFrom: string | null; past: PastTreatment[]; stock: number | null }
/** `errors` block the treatment; `warnings` are shown and left to the engineer. */
export function checkTreatment(i: TreatmentInput): { errors: Message[]; warnings: Message[] } {
  const p = i.product, errors: Message[] = [], warnings: Message[] = [], E = (fr: string, en: string) => errors.push({ fr, en }), W = (fr: string, en: string) => warnings.push({ fr, en });
  if (!p.active_status) E('Produit retiré du registre.', 'Product withdrawn from the register.');
  if (!p.label_checked) E('Étiquette non vérifiée : contrôlez la fiche du produit d’abord.', 'Label not checked: check the product sheet first.');
  if (!p.crops.includes(i.crop)) E('Culture absente de l’étiquette.', 'Crop not on the label.');
  const lo = p.dose_min ?? p.dose_max, hi = p.dose_max ?? p.dose_min;
  if (!p.dose_unit || lo == null || hi == null) E('Dose de l’étiquette absente.', 'Label dose missing.');
  else {
    if (i.dose > hi * 1.0001) E(`Dose supérieure au maximum de l’étiquette (${hi} ${p.dose_unit}).`, `Dose above the label maximum (${hi} ${p.dose_unit}).`);
    if (i.dose < lo * 0.9999) E(`Dose inférieure au minimum de l’étiquette (${lo} ${p.dose_unit}) : efficacité faible et risque de résistance.`, `Dose below the label minimum (${lo} ${p.dose_unit}): weak effect and resistance risk.`);
    if (!unitMatches(p, p.dose_unit)) E('L’unité de dose ne correspond pas à l’unité du produit.', 'The dose unit does not match the product unit.');
    if (p.dose_unit.endsWith('hL') && !(i.sprayLHa! > 0)) E('Volume de bouillie nécessaire pour cette dose.', 'Spray volume needed for this dose.');
  }
  if (p.phi_days == null) E('Délai avant récolte absent de la fiche.', 'Pre-harvest interval missing from the sheet.');
  else {
    const free = addDays(i.day, p.phi_days);
    if (i.harvestFrom && i.harvestFrom >= i.day && free > i.harvestFrom) E(`Délai avant récolte de ${p.phi_days} j : récolte prévue le ${i.harvestFrom}, possible seulement le ${free}.`, `Pre-harvest interval ${p.phi_days} d: harvest planned on ${i.harvestFrom}, allowed only from ${free}.`);
    else if (p.phi_days > 0) W(`Aucune récolte avant le ${free}.`, `No harvest before ${free}.`);
  }
  const same = i.past.filter((t) => t.product.trim().toLowerCase() === p.name.trim().toLowerCase() && t.day <= i.day).sort((a, b) => (a.day < b.day ? 1 : -1));
  if (p.max_applications != null && same.length >= p.max_applications) E(`Nombre maximal d’applications atteint (${p.max_applications}).`, `Maximum number of applications reached (${p.max_applications}).`);
  if (p.min_interval_days != null && same[0] && daysBetween(same[0].day, i.day) < p.min_interval_days) E(`Intervalle minimal de ${p.min_interval_days} j : dernière application le ${same[0].day}.`, `Minimum interval ${p.min_interval_days} d: last applied on ${same[0].day}.`);
  const last = [...i.past].filter((t) => t.moa_group && t.day <= i.day).sort((a, b) => (a.day < b.day ? 1 : -1))[0];
  if (p.moa_group && last?.moa_group?.toLowerCase() === p.moa_group.toLowerCase()) W(`Même mode d’action (${p.moa_group}) que la dernière application : alternez.`, `Same mode of action (${p.moa_group}) as the last treatment: rotate.`);
  const unknown = i.past.filter((t) => !t.moa_group && t.day <= i.day && daysBetween(t.day, i.day) < 14).at(-1);
  if (unknown && ['phyto', 'biocontrol'].includes(p.kind)) W(`Mode d’action inconnu pour « ${unknown.product} », appliqué le ${unknown.day} : vérifiez que la matière active est différente.`, `Unknown mode of action for "${unknown.product}", applied on ${unknown.day}: check that the active ingredient is different.`);
  const q = p.dose_unit ? quantity(i.dose, p.dose_unit, i.areaM2, i.sprayLHa) : null;
  if (q && i.stock != null && q.total > i.stock + 1e-9) W(`Stock insuffisant : ${round(q.total)} ${p.unit} nécessaires, ${round(i.stock)} ${p.unit} disponibles.`, `Not enough stock: ${round(q.total)} ${p.unit} needed, ${round(i.stock)} ${p.unit} available.`);
  if (p.reentry_h) W(`Ne pas rentrer dans la parcelle pendant ${p.reentry_h} h.`, `Keep out of the plot for ${p.reentry_h} h.`);
  return { errors, warnings };
}
const round = (x: number): number => Number(x.toPrecision(4));

export interface FertResult { doses: { id: string; kg: number }[]; achieved: Amounts; /** Share of each need covered, null without need. */ coverage: Record<Element, number | null>; balanced: boolean }
/**
 * Quantities of the registered fertilizers that best cover a need (kg of each
 * element for the plot). Weighted least squares, no negative quantity, and no
 * element more than 10 % above the need when another mix allows it.
 */
export function fertilizerMix(need: Amounts, products: Pick<Product, 'id' | Element>[]): FertResult {
  const used = products.filter((p) => ELEMENTS.some((e) => (p[e] ?? 0) > 0 && need[e] > 0));
  const w = (e: Element) => (need[e] > 0 ? (e === 'cao' || e === 'mgo' ? 0.5 : 1) / need[e] : 0), big = Math.max(...ELEMENTS.map((e) => need[e]), 1e-9);
  // An element that is not needed still counts a little, so that it is not over-supplied.
  const scale = ELEMENTS.map((e) => w(e) || 0.3 / big), a = used.map((p) => ELEMENTS.map((e, i) => ((p[e] ?? 0) / 100) * scale[i])), b = ELEMENTS.map((e, i) => need[e] * scale[i]);
  const x = used.map(() => 0), r = [...b];
  for (let it = 0; it < 20_000; it++) {
    let moved = 0;
    used.forEach((_, j) => {
      const norm = a[j].reduce((s, v) => s + v * v, 0), next = Math.max(0, x[j] + a[j].reduce((s, v, i) => s + v * r[i], 0) / norm), d = next - x[j];
      if (d) { x[j] = next; a[j].forEach((v, i) => { r[i] -= v * d; }); moved = Math.max(moved, Math.abs(d)); }
    });
    if (moved < big * 1e-10) break;
  }
  const achieved = Object.fromEntries(ELEMENTS.map((e) => [e, used.reduce((s, p, j) => s + (x[j] * (p[e] ?? 0)) / 100, 0)])) as Amounts;
  const coverage = Object.fromEntries(ELEMENTS.map((e) => [e, need[e] > 0 ? achieved[e] / need[e] : null])) as FertResult['coverage'];
  return { doses: used.map((p, j) => ({ id: p.id, kg: x[j] })).filter((d) => d.kg > big * 1e-6), achieved, coverage, balanced: (['n', 'p2o5', 'k2o'] as const).every((e) => coverage[e] == null || Math.abs(coverage[e]! - 1) <= 0.1) };
}
