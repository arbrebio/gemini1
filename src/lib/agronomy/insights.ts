/**
 * Automatic checks on recent field data. Plain rules with their threshold in
 * the text: nothing here is a black box, and every alert can be verified.
 */
import { cropById } from './crops';

export interface InsightRecord { type: string; plot_id: string; recorded_at: string; data: Record<string, any>; derived: Record<string, any>; status: string }
export interface InsightPlot { id: string; name: string; system: string; area_m2: number | null }
export interface InsightCycle { plot_id: string; crop: string; planted_on: string; ended_on: string | null; target_yield: number | null }
export interface InsightScene { plot_id: string; acquired_at: string; stats: { ndvi: { mean: number; cv: number | null } | null } }
export interface Insight { plot_id: string; severity: 'high' | 'medium' | 'low'; category: 'irrigation' | 'nutrition' | 'climate' | 'health' | 'yield' | 'other'; fr: string; en: string; detailFr: string; detailEn: string }

const DAY = 86_400_000;
const r1 = (x: number) => String(Math.round(x * 10) / 10), fr = (x: number) => r1(x).replace('.', ',');

const dFr = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

/** Day from which harvest is allowed again after a treatment (its date + interval). */
export const harvestFrom = (treatedIso: string, phiDays: number): string => new Date(Date.parse(treatedIso.slice(0, 10)) + phiDays * DAY).toISOString().slice(0, 10);

export function findInsights(i: { plots: InsightPlot[]; cycles: InsightCycle[]; records: InsightRecord[]; scenes?: InsightScene[]; now?: number }): Insight[] {
  const now = i.now ?? Date.now(), today = new Date(now).toISOString().slice(0, 10), out: Insight[] = [];
  for (const plot of i.plots) {
    const add = (severity: Insight['severity'], category: Insight['category'], f: string, e: string, df: string, de: string) => out.push({ plot_id: plot.id, severity, category, fr: f, en: e, detailFr: df, detailEn: de });
    const recs = i.records.filter((r) => r.plot_id === plot.id && r.status !== 'rejected').sort((a, b) => (a.recorded_at < b.recorded_at ? 1 : -1));
    const last = (type: string, days: number, has: (r: InsightRecord) => boolean = () => true) => recs.find((r) => r.type === type && now - Date.parse(r.recorded_at) <= days * DAY && has(r));
    const cycle = i.cycles.find((c) => c.plot_id === plot.id && c.planted_on <= today && (!c.ended_on || c.ended_on >= today));

    // Harvest interval: every treatment counts, not just the latest.
    const until = recs.filter((r) => r.type === 'treatment' && r.data.phi_days != null).map((r) => ({ d: harvestFrom(r.recorded_at, r.data.phi_days), r })).sort((a, b) => (a.d < b.d ? 1 : -1))[0];
    if (until && until.d > today) add('high', 'health', `Récolte interdite avant le ${dFr(until.d)}`, `No harvest before ${until.d}`, `${until.r.data.product} appliqué le ${dFr(until.r.recorded_at)}, délai avant récolte ${until.r.data.phi_days} j.`, `${until.r.data.product} applied on ${until.r.recorded_at.slice(0, 10)}, pre-harvest interval ${until.r.data.phi_days} d.`);
    for (const h of recs.filter((r) => r.type === 'yield')) {
      const t = recs.find((r) => r.type === 'treatment' && r.data.phi_days != null && r.recorded_at.slice(0, 10) <= h.recorded_at.slice(0, 10) && harvestFrom(r.recorded_at, r.data.phi_days) > h.recorded_at.slice(0, 10));
      if (t) { add('high', 'health', `Récolte du ${dFr(h.recorded_at)} pendant un délai avant récolte`, `Harvest on ${h.recorded_at.slice(0, 10)} inside a pre-harvest interval`, `${t.data.product} du ${dFr(t.recorded_at)} (${t.data.phi_days} j). Isolez le lot et vérifiez.`, `${t.data.product} of ${t.recorded_at.slice(0, 10)} (${t.data.phi_days} d). Set the batch aside and check.`); break; }
    }

    const fert = last('fertigation', 10);
    if (fert) {
      const { drain_pct: dr, ec_delta: de } = fert.derived, ph = fert.data.ph_in;
      if (plot.system === 'soilless' && dr != null && (dr < 15 || dr > 40)) add(dr < 10 ? 'high' : 'medium', 'irrigation', dr < 15 ? `Drainage trop faible : ${fr(dr)} %` : `Drainage élevé : ${fr(dr)} %`, dr < 15 ? `Drain too low: ${r1(dr)}%` : `High drain: ${r1(dr)}%`, 'Repère hors-sol : 15 à 40 %. Trop bas, les sels s’accumulent ; trop haut, eau et engrais sont perdus.', 'Soilless guide: 15 to 40%. Too low lets salts build up; too high wastes water and fertilizer.');
      if (de != null && de > 1.5) add('medium', 'nutrition', `Sels dans le substrat : EC drainage +${fr(de)} mS/cm`, `Salt build-up: drain EC +${r1(de)} mS/cm`, 'Écart supérieur à 1,5 mS/cm avec l’apport : augmentez la fraction de drainage ou baissez l’EC d’apport.', 'More than 1.5 mS/cm above supply: raise the drain fraction or lower supply EC.');
      if (ph != null && (ph < 5.2 || ph > 6.8)) add('medium', 'nutrition', `pH d’apport à ${fr(ph)}`, `Supply pH at ${r1(ph)}`, 'Repère : 5,2 à 6,8. En dehors, plusieurs éléments deviennent moins disponibles.', 'Guide: 5.2 to 6.8. Outside it, several nutrients become less available.');
    }
    const clim = last('climate', 3, (r) => r.derived.vpd_kpa != null);
    if (clim && plot.system !== 'open_field') {
      const v = clim.derived.vpd_kpa;
      if (v < 0.4 || v > 1.6) add('medium', 'climate', v < 0.4 ? `VPD bas : ${fr(v)} kPa` : `VPD élevé : ${fr(v)} kPa`, v < 0.4 ? `Low VPD: ${r1(v)} kPa` : `High VPD: ${r1(v)} kPa`, v < 0.4 ? 'Sous 0,4 kPa : risque de maladies fongiques, aérez.' : 'Au-dessus de 1,6 kPa : stress hydrique, ombrez ou humidifiez.', v < 0.4 ? 'Below 0.4 kPa: fungal disease risk, ventilate.' : 'Above 1.6 kPa: water stress, shade or humidify.');
    }
    const du = last('uniformity', 365, (r) => r.derived.du_pct != null);
    if (du && du.derived.du_pct < 80) add(du.derived.du_pct < 70 ? 'high' : 'medium', 'irrigation', `Uniformité des goutteurs : ${fr(du.derived.du_pct)} %`, `Emitter uniformity: ${r1(du.derived.du_pct)}%`, 'Sous 80 % : rincez les rampes, contrôlez filtres et pression, puis refaites le test.', 'Below 80%: flush laterals, check filters and pressure, then repeat the test.');
    const water = last('water', 730, (r) => r.derived.sar != null || r.data.ec != null), crop = cropById(cycle?.crop);
    if (water?.derived.sar > 9) add('medium', 'irrigation', `Eau sodique : SAR ${fr(water!.derived.sar)}`, `Sodic water: SAR ${r1(water!.derived.sar)}`, 'Au-dessus de 9 : risque de dégradation de la structure du sol.', 'Above 9: risk of soil structure damage.');
    if (water && crop?.ecThreshold != null && water.data.ec > crop.ecThreshold) add('medium', 'irrigation', `Eau trop salée pour la culture (${crop.fr})`, `Water too saline for the crop (${crop.en})`, `EC ${fr(water.data.ec)} dS/m, seuil de la culture ${fr(crop.ecThreshold)} dS/m.`, `EC ${r1(water.data.ec)} dS/m, crop threshold ${r1(crop.ecThreshold)} dS/m.`);
    const sick = last('health', 14, (r) => (r.derived.incidence_pct ?? 0) >= 10 && r.data.category !== 'none');
    if (sick) add(sick.derived.incidence_pct >= 30 ? 'high' : 'medium', 'health', `${sick.data.agent || 'Problème sanitaire'} : ${fr(sick.derived.incidence_pct)} % des plants`, `${sick.data.agent || 'Health problem'}: ${r1(sick.derived.incidence_pct)}% of plants`, `Observé le ${dFr(sick.recorded_at)}.`, `Observed on ${sick.recorded_at.slice(0, 10)}.`);

    const sc = (i.scenes ?? []).filter((s) => s.plot_id === plot.id && s.stats.ndvi).sort((a, b) => (a.acquired_at < b.acquired_at ? 1 : -1));
    if (sc.length > 1 && now - Date.parse(sc[0].acquired_at) < 30 * DAY) {
      const prev = sc.find((s) => Date.parse(sc[0].acquired_at) - Date.parse(s.acquired_at) <= 40 * DAY && s !== sc[0]), drop = prev ? prev.stats.ndvi!.mean - sc[0].stats.ndvi!.mean : 0;
      if (prev && drop > 0.1) add(drop > 0.2 ? 'high' : 'medium', 'other', `NDVI en baisse de ${drop.toFixed(2).replace('.', ',')}`, `NDVI down by ${drop.toFixed(2)}`, `De ${prev.stats.ndvi!.mean.toFixed(2).replace('.', ',')} (${dFr(prev.acquired_at)}) à ${sc[0].stats.ndvi!.mean.toFixed(2).replace('.', ',')} (${dFr(sc[0].acquired_at)}). Récolte, stress ou brume : à contrôler sur place.`, `From ${prev.stats.ndvi!.mean.toFixed(2)} (${prev.acquired_at.slice(0, 10)}) to ${sc[0].stats.ndvi!.mean.toFixed(2)} (${sc[0].acquired_at.slice(0, 10)}). Harvest, stress or haze: check on site.`);
    }
    if (cycle && (!recs[0] || now - Date.parse(recs[0].recorded_at) > 14 * DAY)) add('low', 'other', 'Aucune donnée depuis 14 jours', 'No data for 14 days', 'Une campagne est en cours sur cette parcelle.', 'A crop cycle is running on this plot.');
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
