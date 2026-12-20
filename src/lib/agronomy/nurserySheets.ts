/**
 * The nursery workbook (Modele_suivi_pepiniere_Arbre_Bio_Africa.xlsx):
 * export in the same sheets and column names as the variable dictionary,
 * and import of a filled copy. Pure functions.
 */
import { CROPS, cropById } from './crops';
import { parseNumber } from './forms';
import { normalizeHeader, parseDate, type Cell } from './sheets';
import { concentration, germination, ageOn, uniformity, type DoseUnit, type Fertilizer, type ProductInfo, type Summary } from './nursery';

// Column names exactly as in the template, then the platform's extra columns.
export const SHEETS = {
  sowing: { name: 'Sémis', head: ['Campagne', 'ID_lot', 'Culture', 'Variété', 'Date_semis', 'Graines_semées', 'Plants_germés', 'Non_germés', 'Taux_de_germination en %', 'Substrat', 'Destination', 'Origine_semences', 'Observations_initiales'], extra: ['Lot_semences', 'Traitement_semences', 'Contenant', 'Coût_semences_FCFA', 'Date_cible_repiquage', 'Feuilles_cibles', 'Statut'] },
  observation: { name: 'observation', head: ['Date_observation', 'ID_lot', 'Jours_depuis_semis', 'Plants_vivants', 'Plants_morts_cumulés', 'Plants_atteints', 'Symptômes_observés', 'Hauteur_moyenne_cm', 'Feuilles_vraies_moy', 'Vigueur_1 à 5', 'Observations'], extra: ['Hauteurs_mesurées_cm', 'CV_hauteur_%', 'Diamètre_tige_mm', 'Motte_1 à 5', 'Temp_min_C', 'Temp_max_C', 'HR_%', 'Humidité_substrat'] },
  input: { name: 'Apports eau_engrais', head: ['Date_operation', 'ID_lot', 'Type_apport', 'Volume_eau_L', 'Engrais_1_nom', 'Engrais_1_quantite_g', 'Engrais_2_nom', 'Engrais_2_quantite_g', 'Concentration_totale_g_L', 'pH_solution', 'EC_mS_cm', 'Méthode_application', 'Observations'], extra: ['Engrais_1_quantite_mL', 'Engrais_2_quantite_mL', 'Autres_engrais'] },
  treatment: { name: 'Traitement', head: ['ID_traitement', 'Date_traitement', 'ID_lot', 'Motif', 'Nom_commercial_produit', 'Matière_active', 'Catégorie_produit', 'Dose_appliquée', 'Volume (L)', 'Méthode_application'], extra: ['Unité_dose', 'Cible', 'Opérateur', 'Observations', 'Alertes_étiquette'] },
  transplant: { name: 'Repiquage', head: ['Date_repiquage', 'ID_lot', 'Plants_repiqués', 'Parcelle', 'Plantation', 'Observations'], extra: [] },
  summary: { name: 'Synthèse', head: ['ID_lot', 'Culture', 'Variété', 'Jours_depuis_semis', 'Taux_de_germination en %', 'Plants_vivants', 'Taux_de_survie en %', 'Plants_repiqués', 'Plants_restants', 'Hauteur_moyenne_cm', 'Feuilles_vraies_moy', 'Phase', 'Prêt_à_repiquer', 'Coût_par_plant_FCFA'], extra: [] },
} as const;

// Choices, in the dictionary's words.
export const KIND_FR: Record<string, string> = { irrigation: 'Irrigation simple', fertigation: 'Fertigation', fertilizer: 'Application d’engrais', other: 'Autre' };
export const INPUT_METHOD_FR: Record<string, string> = { manual: 'Arrosage manuel', sprinkler: 'Aspersion', drip: 'Goutte-à-goutte', other: 'Autre' };
export const REASON_FR: Record<string, string> = { preventive: 'Préventif', curative: 'Curatif', other: 'Autre' };
export const CATEGORY_FR: Record<string, string> = { fungicide: 'Fongicide', insecticide: 'Insecticide', acaricide: 'Acaricide', bactericide: 'Bactéricide', nematicide: 'Nématicide', herbicide: 'Herbicide', other: 'Autre' };
export const TREAT_METHOD_FR: Record<string, string> = { spray: 'Pulvérisation', drench: 'Arrosage au substrat', other: 'Autre' };
export const MOISTURE_FR: Record<string, string> = { dry: 'Sec', good: 'Correct', wet: 'Détrempé' };
export const STATUS_FR: Record<string, string> = { active: 'En cours', closed: 'Clôturé', discarded: 'Abandonné' };
export const PHASE_FR: Record<string, string> = { germination: 'Germination', growth: 'Croissance', ready: 'Prêt à repiquer', overdue: 'Trop âgé', transplanted: 'Repiqué', closed: 'Clôturé', discarded: 'Abandonné' };

// ── Export ────────────────────────────────────────────────────────────────
export interface ExportLot {
  code: string; campaign: string; crop: string; variety: string; sown_on: string; seeds_sown: number; germinated: number | null; substrate: string | null; destination: string | null; seed_origin: string | null; initial_notes: string | null;
  seed_lot: string | null; seed_treatment: string | null; container: string | null; seed_cost: number | null; target_ready_on: string | null; target_leaves: number | null; status: string; summary?: Summary;
}
export interface ExportData {
  lots: ExportLot[];
  observations: { lot: string; sown_on: string; observed_on: string; alive: number; dead_cumulative: number; affected: number | null; symptoms: string | null; height_cm: number | null; heights: number[] | null; true_leaves: number | null; vigor: number | null; notes: string | null; stem_mm: number | null; root_score: number | null; temp_min: number | null; temp_max: number | null; rh_pct: number | null; moisture: string | null }[];
  inputs: { lot: string; applied_on: string; kind: string; water_l: number | null; fertilizers: Fertilizer[]; ph: number | null; ec: number | null; method: string | null; notes: string | null }[];
  treatments: { lot: string; code: string; treated_on: string; reason: string; product_name: string; active_ingredient: string | null; category: string; dose: number; dose_unit: string; volume_l: number | null; method: string; target: string | null; operator: string | null; notes: string | null; warnings: { fr: string }[] }[];
  transplants: { lot: string; transplanted_on: string; plants: number; plot: string; cycle: string | null; notes: string | null }[];
  products: Map<string, ProductInfo>;
}
const date = (iso: string | null | undefined): Date | null => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`) : null);
const r2 = (x: number | null | undefined, d = 2): number | null => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);

export function workbook(d: ExportData): { name: string; rows: Cell[][] }[] {
  const sheet = (k: keyof typeof SHEETS, rows: Cell[][]) => ({ name: SHEETS[k].name, rows: [[...SHEETS[k].head, ...SHEETS[k].extra], ...rows] });
  const crop = (id: string) => cropById(id)?.fr ?? id;
  return [
    sheet('sowing', d.lots.map((l) => { const g = germination(l.seeds_sown, l.germinated); return [l.campaign, l.code, crop(l.crop), l.variety, date(l.sown_on), l.seeds_sown, l.germinated, g.notGerminated, r2(g.rate), l.substrate, l.destination, l.seed_origin, l.initial_notes, l.seed_lot, l.seed_treatment, l.container, l.seed_cost, date(l.target_ready_on), l.target_leaves, STATUS_FR[l.status] ?? l.status]; })),
    sheet('observation', d.observations.map((o) => [date(o.observed_on), o.lot, ageOn(o.sown_on, o.observed_on), o.alive, o.dead_cumulative, o.affected, o.symptoms, o.height_cm, o.true_leaves, o.vigor, o.notes, o.heights?.join(' ; ') || null, r2(uniformity(o.heights)?.cv ?? null, 1), o.stem_mm, o.root_score, o.temp_min, o.temp_max, o.rh_pct, o.moisture ? MOISTURE_FR[o.moisture] : null])),
    sheet('input', d.inputs.map((i) => {
      const f = (n: number) => i.fertilizers[n], g = (n: number) => (f(n)?.unit === 'g' ? f(n).quantity : null), ml = (n: number) => (f(n)?.unit === 'mL' ? f(n).quantity : null);
      const c = concentration(i, d.products);
      return [date(i.applied_on), i.lot, KIND_FR[i.kind] ?? i.kind, i.water_l, f(0)?.name ?? null, g(0), f(1)?.name ?? null, g(1), r2(c.gL, 3), i.ph, i.ec, i.method ? INPUT_METHOD_FR[i.method] : null, i.notes, ml(0), ml(1), i.fertilizers.slice(2).map((x) => `${x.name} ${x.quantity} ${x.unit}`).join(' ; ') || null];
    })),
    sheet('treatment', d.treatments.map((t) => [t.code, date(t.treated_on), t.lot, REASON_FR[t.reason], t.product_name, t.active_ingredient, CATEGORY_FR[t.category], t.dose, t.volume_l, TREAT_METHOD_FR[t.method], t.dose_unit, t.target, t.operator, t.notes, t.warnings.map((w) => w.fr).join(' ; ') || null])),
    sheet('transplant', d.transplants.map((t) => [date(t.transplanted_on), t.lot, t.plants, t.plot, t.cycle, t.notes])),
    sheet('summary', d.lots.filter((l) => l.summary).map((l) => { const s = l.summary!; return [l.code, crop(l.crop), l.variety, s.age, r2(s.germinationRate), s.alive, r2(s.survivalPct), s.transplanted, s.remaining, s.height, s.leaves, PHASE_FR[s.phase], s.readiness.ready ? 'Oui' : 'Non', r2(s.cost.perPlant, 0)]; })),
  ];
}

// ── Import ────────────────────────────────────────────────────────────────
export interface Problem { sheet: string; row: number; fr: string; en: string }
export interface Parsed {
  lots: { campaign: string | null; code: string; crop: string; variety: string; sown_on: string; seeds_sown: number; germinated: number | null; substrate: string | null; destination: string | null; seed_origin: string | null; initial_notes: string | null; seed_lot: string | null; seed_treatment: string | null; container: string | null; seed_cost: number | null; target_ready_on: string | null; target_leaves: number | null }[];
  observations: { key: string; lot: string; observed_on: string; alive: number; dead_cumulative: number; affected: number | null; symptoms: string | null; height_cm: number | null; heights: number[] | null; true_leaves: number | null; vigor: number | null; notes: string | null; stem_mm: number | null; root_score: number | null; temp_min: number | null; temp_max: number | null; rh_pct: number | null }[];
  inputs: { key: string; lot: string; applied_on: string; kind: string; water_l: number | null; fertilizers: { name: string; quantity: number; unit: 'g' | 'mL' }[]; ph: number | null; ec: number | null; method: string | null; notes: string | null }[];
  treatments: { key: string; lot: string; code: string | null; treated_on: string; reason: string; product_name: string; active_ingredient: string | null; category: string; dose: number; dose_unit: DoseUnit | null; volume_l: number | null; method: string; target: string | null; operator: string | null; notes: string | null }[];
  problems: Problem[];
}
const n = (s: string) => normalizeHeader(s);
/** Short stable fingerprint of a row, so importing the same file twice adds nothing. */
export function fingerprint(s: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519); }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}
const choose = (raw: string, map: Record<string, string>, fallback: string): string => {
  const k = n(raw);
  if (!k) return fallback;
  for (const [v, label] of Object.entries(map)) if (n(label) === k || n(v) === k) return v;
  return fallback;
};
const ALIASES: Record<string, string> = { pulverisateur: 'spray', pulverisation: 'spray', arrosageausubstrat: 'drench', applicationdengrais: 'fertilizer', engrais: 'fertilizer', irrigation: 'irrigation', irrigationsimple: 'irrigation', goutteagoutte: 'drip', aspersion: 'sprinkler', arrosagemanuel: 'manual', fongicide: 'fungicide', bactericide: 'bactericide', nematicide: 'nematicide', preventif: 'preventive', curatif: 'curative' };
const pickChoice = (raw: string, map: Record<string, string>, fallback: string) => { const a = ALIASES[n(raw)]; return a && a in map ? a : choose(raw, map, fallback); };
export const cropFromName = (raw: string): string | null => {
  const k = n(raw);
  return CROPS.find((c) => [c.id, c.fr, c.en, ...c.fr.split('/'), ...c.en.split('/')].some((x) => n(x) === k))?.id ?? null;
};

export function parseWorkbook(sheets: { name: string; rows: string[][] }[], defaultDoseUnit: DoseUnit | null): Parsed {
  const out: Parsed = { lots: [], observations: [], inputs: [], treatments: [], problems: [] };
  const find = (key: keyof typeof SHEETS) => sheets.find((s) => n(s.name) === n(SHEETS[key].name));
  const read = (key: keyof typeof SHEETS, each: (get: (col: string) => string, row: number, sheet: string) => void) => {
    const s = find(key);
    if (!s || !s.rows.length) return;
    const head = s.rows[0].map((h) => n(h ?? '')), cols = [...SHEETS[key].head, ...SHEETS[key].extra];
    const idx = new Map(cols.map((c) => [n(c), head.indexOf(n(c))]));
    s.rows.slice(1).forEach((r, i) => each((c) => String(r[idx.get(n(c)) ?? -1] ?? '').trim(), i + 2, s.name));
  };
  const P = (sheet: string, row: number, fr: string, en: string) => out.problems.push({ sheet, row, fr, en });
  const num = (v: string): number | null => { if (!v) return null; const x = parseNumber(v); return Number.isFinite(x) ? x : NaN; };
  const day = (v: string): string | null => (v ? parseDate(v)?.slice(0, 10) ?? null : null);
  const bad = (sheet: string, row: number, what: string) => P(sheet, row, `${what} illisible : ligne ignorée.`, `${what} unreadable: row skipped.`);

  read('sowing', (g, row, sheet) => {
    const code = g('ID_lot');
    if (!code) return;
    const crop = cropFromName(g('Culture')), sown = day(g('Date_semis')), seeds = num(g('Graines_semées')), germ = num(g('Plants_germés'));
    if (!g('Culture') && !g('Variété') && !g('Date_semis')) return P(sheet, row, `Lot ${code} sans culture, variété ni date : ligne ignorée.`, `Lot ${code} has no crop, variety or date: row skipped.`);
    if (!/^[A-Za-z0-9_-]{1,60}$/.test(code)) return bad(sheet, row, 'ID_lot');
    if (!crop) return P(sheet, row, `Culture « ${g('Culture')} » inconnue : ligne ignorée.`, `Unknown crop "${g('Culture')}": row skipped.`);
    if (!g('Variété')) return P(sheet, row, `Lot ${code} sans variété : ligne ignorée.`, `Lot ${code} has no variety: row skipped.`);
    if (!sown) return bad(sheet, row, 'Date_semis');
    if (seeds == null || !Number.isInteger(seeds) || seeds <= 0) return bad(sheet, row, 'Graines_semées');
    if (germ != null && (!Number.isInteger(germ) || germ < 0 || germ > seeds)) return bad(sheet, row, 'Plants_germés');
    const cost = num(g('Coût_semences_FCFA')), leaves = num(g('Feuilles_cibles'));
    out.lots.push({
      campaign: g('Campagne') || null, code, crop, variety: g('Variété'), sown_on: sown, seeds_sown: seeds, germinated: germ, substrate: g('Substrat') || null, destination: g('Destination') || null,
      seed_origin: g('Origine_semences') || null, initial_notes: g('Observations_initiales') || null, seed_lot: g('Lot_semences') || null, seed_treatment: g('Traitement_semences') || null, container: g('Contenant') || null,
      seed_cost: Number.isFinite(cost) ? cost : null, target_ready_on: day(g('Date_cible_repiquage')), target_leaves: Number.isFinite(leaves) ? leaves : null,
    });
  });
  read('observation', (g, row, sheet) => {
    const lot = g('ID_lot'), d = day(g('Date_observation'));
    if (!lot && !d) return;
    if (!lot) return P(sheet, row, 'ID_lot manquant : ligne ignorée.', 'ID_lot missing: row skipped.');
    if (!d) return bad(sheet, row, 'Date_observation');
    const alive = num(g('Plants_vivants')), dead = num(g('Plants_morts_cumulés')) ?? 0;
    if (alive == null || !Number.isInteger(alive) || alive < 0) return bad(sheet, row, 'Plants_vivants');
    if (!Number.isInteger(dead) || dead < 0) return bad(sheet, row, 'Plants_morts_cumulés');
    const f = (c: string) => { const x = num(g(c)); return Number.isFinite(x) ? x : null; };
    const heights = g('Hauteurs_mesurées_cm') ? g('Hauteurs_mesurées_cm').split(/[;\s]+/).filter(Boolean).map(parseNumber).filter(Number.isFinite) : null;
    const vigor = f('Vigueur_1 à 5'), roots = f('Motte_1 à 5');
    out.observations.push({
      key: fingerprint(`obs|${lot}|${d}|${g('Plants_vivants')}|${g('Plants_morts_cumulés')}|${g('Hauteur_moyenne_cm')}`), lot, observed_on: d, alive, dead_cumulative: dead, affected: f('Plants_atteints'),
      symptoms: g('Symptômes_observés') || null, height_cm: f('Hauteur_moyenne_cm'), heights: heights?.length ? heights : null, true_leaves: f('Feuilles_vraies_moy'),
      vigor: vigor != null && Number.isInteger(vigor) && vigor >= 1 && vigor <= 5 ? vigor : null, notes: g('Observations') || null, stem_mm: f('Diamètre_tige_mm'),
      root_score: roots != null && Number.isInteger(roots) && roots >= 1 && roots <= 5 ? roots : null, temp_min: f('Temp_min_C'), temp_max: f('Temp_max_C'), rh_pct: f('HR_%'),
    });
    if (vigor != null && !(Number.isInteger(vigor) && vigor >= 1 && vigor <= 5)) P(sheet, row, 'Vigueur hors de 1 à 5 : non importée.', 'Vigour outside 1 to 5: not imported.');
  });
  read('input', (g, row, sheet) => {
    const lot = g('ID_lot'), d = day(g('Date_operation'));
    if (!lot && !d) return;
    if (!lot) return P(sheet, row, 'ID_lot manquant : ligne ignorée.', 'ID_lot missing: row skipped.');
    if (!d) return bad(sheet, row, 'Date_operation');
    const ferts: { name: string; quantity: number; unit: 'g' | 'mL' }[] = [];
    for (const k of [1, 2]) {
      const name = g(`Engrais_${k}_nom`), qg = num(g(`Engrais_${k}_quantite_g`)), qml = num(g(`Engrais_${k}_quantite_mL`));
      if (!name && qg == null && qml == null) continue;
      const q = qg ?? qml;
      if (!name || q == null || !Number.isFinite(q) || q <= 0) { P(sheet, row, `Engrais ${k} incomplet : non importé.`, `Fertilizer ${k} incomplete: not imported.`); continue; }
      ferts.push({ name, quantity: q, unit: qg != null ? 'g' : 'mL' });
    }
    const water = num(g('Volume_eau_L')), ph = num(g('pH_solution')), ec = num(g('EC_mS_cm'));
    const kind = g('Type_apport') ? pickChoice(g('Type_apport'), KIND_FR, 'other') : ferts.length ? (water ? 'fertigation' : 'fertilizer') : 'irrigation';
    out.inputs.push({
      key: fingerprint(`in|${lot}|${d}|${g('Type_apport')}|${g('Volume_eau_L')}|${ferts.map((f) => f.name + f.quantity).join(',')}|${row}`), lot, applied_on: d, kind,
      water_l: Number.isFinite(water) ? water : null, fertilizers: ferts, ph: Number.isFinite(ph) ? ph : null, ec: Number.isFinite(ec) ? ec : null,
      method: g('Méthode_application') ? pickChoice(g('Méthode_application'), INPUT_METHOD_FR, 'other') : null, notes: g('Observations') || null,
    });
  });
  read('treatment', (g, row, sheet) => {
    const lot = g('ID_lot'), d = day(g('Date_traitement'));
    if (!lot && !d && !g('Nom_commercial_produit')) return;
    if (!lot) return P(sheet, row, 'ID_lot manquant : ligne ignorée.', 'ID_lot missing: row skipped.');
    if (!d) return bad(sheet, row, 'Date_traitement');
    if (!g('Nom_commercial_produit')) return P(sheet, row, 'Produit manquant : ligne ignorée.', 'Product missing: row skipped.');
    const dose = num(g('Dose_appliquée')), vol = num(g('Volume (L)'));
    if (dose == null || !Number.isFinite(dose) || dose <= 0) return bad(sheet, row, 'Dose_appliquée');
    const unit = (['mL/L', 'g/L', 'mL/10L', 'g/10L', 'mL', 'g'] as DoseUnit[]).find((u) => n(u) === n(g('Unité_dose')) && g('Unité_dose')) ?? defaultDoseUnit;
    if (!unit) return P(sheet, row, 'Unité de dose inconnue : choisissez l’unité des doses du fichier.', 'Unknown dose unit: choose the file’s dose unit.');
    out.treatments.push({
      key: fingerprint(`trt|${lot}|${d}|${g('ID_traitement')}|${g('Nom_commercial_produit')}|${g('Dose_appliquée')}`), lot, code: /^[A-Za-z0-9_-]{1,40}$/.test(g('ID_traitement')) ? g('ID_traitement') : null, treated_on: d,
      reason: pickChoice(g('Motif'), REASON_FR, 'other'), product_name: g('Nom_commercial_produit'), active_ingredient: g('Matière_active') || null,
      category: pickChoice(g('Catégorie_produit'), CATEGORY_FR, 'other'), dose, dose_unit: unit, volume_l: Number.isFinite(vol) && vol! > 0 ? vol : null,
      method: pickChoice(g('Méthode_application'), TREAT_METHOD_FR, 'other'), target: g('Cible') || null, operator: g('Opérateur') || null, notes: g('Observations') || null,
    });
  });
  if (!find('sowing') && !find('observation') && !find('input') && !find('treatment')) out.problems.push({ sheet: '', row: 0, fr: 'Aucune feuille du modèle pépinière (Sémis, observation, Apports eau_engrais, Traitement).', en: 'No sheet of the nursery template (Sémis, observation, Apports eau_engrais, Traitement).' });
  out.observations.sort((a, b) => (a.observed_on < b.observed_on ? -1 : 1));
  return out;
}
