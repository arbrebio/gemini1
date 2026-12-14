/**
 * Data-collection protocols. This single definition drives the entry form,
 * the server validation, CSV/Excel import, the KoboToolbox XLSForm and the
 * analysis page, so a rule can never differ between them.
 *
 * `min`/`max` are physical limits: a value outside is refused.
 * `lo`/`hi` are the usual agronomic range: a value outside is kept but
 * flagged for checking.
 */
import { vpd, growingDegreeDays } from './climate';
import { cropById } from './crops';
import { drainPct, sar } from './fertigation';
import { uniformity } from './irrigation';
import { soilTexture, tonnesPerHa } from './production';

export type Option = [value: string, fr: string, en: string];
export interface Field {
  key: string; fr: string; en: string; unit?: string; type: 'number' | 'int' | 'text' | 'select' | 'list';
  min?: number; max?: number; lo?: number; hi?: number; options?: Option[]; required?: boolean; long?: boolean;
}
export interface Context { area_m2?: number | null; density?: number | null; crop?: string | null }
export interface Issue { field: string | null; fr: string; en: string }
type Values = Record<string, any>;
export interface FormDef {
  type: string; fr: string; en: string; icon: string; fields: Field[];
  /** At least one of these must be filled in. */ oneOf?: string[];
  check?: (v: Values) => Issue[];
  derive?: (v: Values, c: Context) => Record<string, number | string | null>;
}

const num = (key: string, fr: string, en: string, unit: string, min: number, max: number, lo?: number, hi?: number, required = false): Field =>
  ({ key, fr, en, unit, type: 'number', min, max, lo, hi, required });
const int = (...a: Parameters<typeof num>): Field => ({ ...num(...a), type: 'int' });
const txt = (key: string, fr: string, en: string, required = false, long = false): Field => ({ key, fr, en, type: 'text', required, long });
const sel = (key: string, fr: string, en: string, options: Option[], required = false): Field => ({ key, fr, en, type: 'select', options, required });
const issue = (field: string | null, fr: string, en: string): Issue => ({ field, fr, en });
const both = (v: Values, ...k: string[]) => k.every((x) => typeof v[x] === 'number');

export const FORMS: FormDef[] = [
  {
    type: 'growth', fr: 'Croissance', en: 'Growth', icon: 'fa-seedling',
    oneOf: ['height_cm', 'stem_mm', 'leaves', 'trusses', 'lai', 'spad', 'cover_pct'],
    fields: [
      int('plants', 'Plants mesurés', 'Plants measured', '', 1, 10000, 5, 500),
      num('height_cm', 'Hauteur moyenne', 'Mean height', 'cm', 0, 4000, 1, 1500),
      num('stem_mm', 'Diamètre de tige', 'Stem diameter', 'mm', 0, 2000, 1, 600),
      num('leaves', 'Nombre de feuilles', 'Leaf count', '', 0, 1000, 1, 200),
      num('trusses', 'Bouquets / régimes', 'Trusses / bunches', '', 0, 200, 0, 40),
      num('lai', 'Indice foliaire (LAI)', 'Leaf area index (LAI)', 'm²/m²', 0, 15, 0.1, 8),
      num('spad', 'Chlorophylle SPAD', 'SPAD chlorophyll', 'SPAD', 0, 100, 20, 70),
      num('cover_pct', 'Couverture du sol', 'Ground cover', '%', 0, 100),
      sel('vigour', 'Vigueur', 'Vigour', [['1', '1 - très faible', '1 - very weak'], ['2', '2 - faible', '2 - weak'], ['3', '3 - moyenne', '3 - average'], ['4', '4 - bonne', '4 - good'], ['5', '5 - excellente', '5 - excellent']]),
    ],
  },
  {
    type: 'phenology', fr: 'Phénologie', en: 'Phenology', icon: 'fa-calendar-day',
    fields: [
      sel('stage', 'Stade', 'Stage', [['emergence', 'Levée / reprise', 'Emergence / establishment'], ['vegetative', 'Végétatif', 'Vegetative'], ['flowering', 'Floraison', 'Flowering'], ['fruit_set', 'Nouaison', 'Fruit set'], ['fruit_growth', 'Grossissement', 'Fruit growth'], ['ripening', 'Maturation', 'Ripening'], ['harvest', 'Récolte', 'Harvest'], ['senescence', 'Sénescence', 'Senescence']], true),
      int('bbch', 'Code BBCH', 'BBCH code', '', 0, 99),
      num('plants_pct', 'Plants au stade', 'Plants at this stage', '%', 0, 100),
    ],
  },
  {
    type: 'yield', fr: 'Rendement', en: 'Yield', icon: 'fa-weight-hanging',
    fields: [
      num('harvest_kg', 'Masse récoltée', 'Harvested mass', 'kg', 0, 5e6, undefined, undefined, true),
      num('area_m2', 'Surface récoltée (vide = parcelle)', 'Harvested area (blank = whole plot)', 'm²', 0.1, 1e8),
      num('marketable_kg', 'Masse commercialisable', 'Marketable mass', 'kg', 0, 5e6),
      int('fruits', 'Nombre de fruits', 'Fruit count', '', 0, 1e8),
      num('brix', 'Sucre (Brix)', 'Sugar (Brix)', '°Bx', 0, 40, 2, 25),
      num('moisture_pct', 'Humidité du produit', 'Produce moisture', '%', 0, 100),
    ],
    check: (v) => (both(v, 'marketable_kg', 'harvest_kg') && v.marketable_kg > v.harvest_kg ? [issue('marketable_kg', 'La masse commercialisable dépasse la masse récoltée', 'Marketable mass exceeds harvested mass')] : []),
    derive: (v, c) => {
      const area = v.area_m2 ?? c.area_m2;
      return {
        yield_t_ha: area ? tonnesPerHa(v.harvest_kg, area) : null,
        marketable_pct: v.marketable_kg != null && v.harvest_kg > 0 ? (100 * v.marketable_kg) / v.harvest_kg : null,
        fruit_g: v.fruits > 0 ? (1000 * v.harvest_kg) / v.fruits : null,
      };
    },
  },
  {
    type: 'irrigation', fr: 'Irrigation', en: 'Irrigation', icon: 'fa-droplet',
    fields: [
      num('volume_m3', 'Volume apporté', 'Volume applied', 'm³', 0, 1e6, undefined, undefined, true),
      num('area_m2', 'Surface irriguée (vide = parcelle)', 'Irrigated area (blank = whole plot)', 'm²', 0.1, 1e8),
      num('duration_min', 'Durée', 'Duration', 'min', 0, 2880, 1, 720),
      num('pressure_bar', 'Pression', 'Pressure', 'bar', 0, 25, 0.5, 8),
      num('tension_kpa', 'Tension du sol', 'Soil tension', 'kPa', 0, 1500, 5, 80),
      num('moisture_pct', 'Humidité du sol (vol.)', 'Soil moisture (vol.)', '%', 0, 100, 5, 55),
    ],
    derive: (v, c) => {
      const area = v.area_m2 ?? c.area_m2;
      return { depth_mm: area ? (1000 * v.volume_m3) / area : null, flow_m3h: v.duration_min > 0 ? (60 * v.volume_m3) / v.duration_min : null };
    },
  },
  {
    type: 'fertigation', fr: 'Fertigation / hors-sol', en: 'Fertigation / soilless', icon: 'fa-flask',
    oneOf: ['ec_in', 'ph_in', 'ec_drain', 'ph_drain'],
    fields: [
      num('ec_in', "EC à l'apport", 'Supply EC', 'mS/cm', 0, 20, 0.5, 4), num('ph_in', "pH à l'apport", 'Supply pH', '', 0, 14, 5.2, 6.8),
      num('ec_drain', 'EC du drainage', 'Drain EC', 'mS/cm', 0, 30, 0.5, 6), num('ph_drain', 'pH du drainage', 'Drain pH', '', 0, 14, 5, 7.5),
      num('supply_ml', 'Apport par goutteur', 'Supply per dripper', 'mL', 0, 1e5), num('drain_ml', 'Drainage par goutteur', 'Drain per dripper', 'mL', 0, 1e5),
      num('water_temp', "Température de l'eau", 'Water temperature', '°C', 0, 60, 15, 32),
      num('no3', 'NO₃', 'NO₃', 'mg/L', 0, 5000, 50, 1500), num('k', 'K', 'K', 'mg/L', 0, 3000, 50, 600), num('ca', 'Ca', 'Ca', 'mg/L', 0, 3000, 40, 500),
    ],
    check: (v) => (both(v, 'drain_ml', 'supply_ml') && v.drain_ml > v.supply_ml ? [issue('drain_ml', "Le drainage dépasse l'apport", 'Drain exceeds supply')] : []),
    derive: (v) => ({ drain_pct: both(v, 'drain_ml') && v.supply_ml > 0 ? drainPct(v.drain_ml, v.supply_ml) : null, ec_delta: both(v, 'ec_in', 'ec_drain') ? v.ec_drain - v.ec_in : null }),
  },
  {
    type: 'climate', fr: 'Climat (serre ou plein champ)', en: 'Climate (greenhouse or field)', icon: 'fa-temperature-half',
    oneOf: ['t_max', 't_min', 't_mean', 'rh_mean', 'rh_max', 'rh_min', 'rain_mm', 'co2_ppm', 'ppfd', 'rs_mj'],
    fields: [
      num('t_max', 'Température max', 'Max temperature', '°C', -20, 70, 10, 48), num('t_min', 'Température min', 'Min temperature', '°C', -30, 60, 5, 35), num('t_mean', 'Température moyenne', 'Mean temperature', '°C', -25, 65, 10, 40),
      num('rh_max', 'Humidité max', 'Max humidity', '%', 0, 100), num('rh_min', 'Humidité min', 'Min humidity', '%', 0, 100), num('rh_mean', 'Humidité moyenne', 'Mean humidity', '%', 0, 100, 20, 98),
      num('rain_mm', 'Pluie', 'Rain', 'mm', 0, 1000, 0, 150), num('wind_ms', 'Vent à 2 m', 'Wind at 2 m', 'm/s', 0, 80, 0, 12), num('rs_mj', 'Rayonnement', 'Solar radiation', 'MJ/m²/j', 0, 45, 3, 32),
      num('ppfd', 'PPFD', 'PPFD', 'µmol/m²/s', 0, 3000, 0, 2300), num('co2_ppm', 'CO₂', 'CO₂', 'ppm', 100, 10000, 300, 1500),
    ],
    check: (v) => [
      ...(both(v, 't_max', 't_min') && v.t_min > v.t_max ? [issue('t_min', 'Température min supérieure à la max', 'Min temperature above max')] : []),
      ...(both(v, 'rh_max', 'rh_min') && v.rh_min > v.rh_max ? [issue('rh_min', 'Humidité min supérieure à la max', 'Min humidity above max')] : []),
      ...(both(v, 't_mean', 't_max') && v.t_mean > v.t_max ? [issue('t_mean', 'Moyenne supérieure à la max', 'Mean above max')] : []),
      ...(both(v, 't_mean', 't_min') && v.t_mean < v.t_min ? [issue('t_mean', 'Moyenne inférieure à la min', 'Mean below min')] : []),
    ],
    derive: (v, c) => {
      const t = v.t_mean ?? (both(v, 't_max', 't_min') ? (v.t_max + v.t_min) / 2 : null), rh = v.rh_mean ?? (both(v, 'rh_max', 'rh_min') ? (v.rh_max + v.rh_min) / 2 : null), crop = cropById(c.crop);
      return { vpd_kpa: t != null && rh != null ? vpd(t, rh) : null, gdd: crop && both(v, 't_max', 't_min') ? growingDegreeDays(v.t_max, v.t_min, crop.tBase, crop.tCap) : null };
    },
  },
  {
    type: 'soil', fr: 'Analyse de sol', en: 'Soil analysis', icon: 'fa-layer-group',
    oneOf: ['ph', 'ec', 'om_pct', 'n_pct', 'p_ppm', 'k_ppm', 'sand_pct'],
    fields: [
      num('depth_cm', 'Profondeur', 'Depth', 'cm', 0, 300, 5, 120), num('ph', 'pH eau', 'pH (water)', '', 0, 14, 4.5, 8.5), num('ec', 'EC', 'EC', 'dS/m', 0, 50, 0, 4),
      num('om_pct', 'Matière organique', 'Organic matter', '%', 0, 100, 0.3, 12), num('n_pct', 'Azote total', 'Total nitrogen', '%', 0, 10, 0.02, 0.6),
      num('p_ppm', 'P assimilable', 'Available P', 'mg/kg', 0, 5000, 1, 200), num('k_ppm', 'K échangeable', 'Exchangeable K', 'mg/kg', 0, 10000, 20, 1000), num('ca_ppm', 'Ca', 'Ca', 'mg/kg', 0, 50000, 100, 8000), num('mg_ppm', 'Mg', 'Mg', 'mg/kg', 0, 20000, 20, 1500),
      num('cec', 'CEC', 'CEC', 'cmol/kg', 0, 200, 2, 50), num('sand_pct', 'Sable', 'Sand', '%', 0, 100), num('silt_pct', 'Limon', 'Silt', '%', 0, 100), num('clay_pct', 'Argile', 'Clay', '%', 0, 100),
    ],
    check: (v) => (both(v, 'sand_pct', 'silt_pct', 'clay_pct') && Math.abs(v.sand_pct + v.silt_pct + v.clay_pct - 100) > 2 ? [issue('clay_pct', 'Sable + limon + argile doit faire 100 %', 'Sand + silt + clay must add up to 100%')] : []),
    derive: (v) => ({ texture: both(v, 'sand_pct', 'silt_pct', 'clay_pct') ? soilTexture(v.sand_pct, v.silt_pct, v.clay_pct) : null }),
  },
  {
    type: 'water', fr: "Analyse d'eau", en: 'Water analysis', icon: 'fa-vial',
    oneOf: ['ec', 'ph', 'na', 'hco3', 'cl'],
    fields: [
      sel('source', 'Source', 'Source', [['borehole', 'Forage', 'Borehole'], ['river', 'Rivière', 'River'], ['dam', 'Barrage / retenue', 'Dam / pond'], ['rain', 'Eau de pluie', 'Rainwater'], ['network', 'Réseau', 'Mains']]),
      num('ec', 'EC', 'EC', 'dS/m', 0, 60, 0, 3), num('ph', 'pH', 'pH', '', 0, 14, 5.5, 8.5), num('na', 'Na', 'Na', 'mg/L', 0, 20000, 0, 300), num('ca', 'Ca', 'Ca', 'mg/L', 0, 5000, 0, 400), num('mg', 'Mg', 'Mg', 'mg/L', 0, 5000, 0, 150),
      num('hco3', 'HCO₃', 'HCO₃', 'mg/L', 0, 5000, 0, 500), num('cl', 'Cl', 'Cl', 'mg/L', 0, 30000, 0, 350), num('no3', 'NO₃', 'NO₃', 'mg/L', 0, 2000, 0, 100), num('fe', 'Fe', 'Fe', 'mg/L', 0, 200, 0, 1.5), num('b', 'B', 'B', 'mg/L', 0, 100, 0, 2),
    ],
    derive: (v) => ({ sar: both(v, 'na', 'ca', 'mg') && v.ca + v.mg > 0 ? sar(v.na, v.ca, v.mg) : null }),
  },
  {
    type: 'uniformity', fr: "Test d'uniformité des goutteurs", en: 'Emitter uniformity test', icon: 'fa-faucet-drip',
    fields: [
      { key: 'flows', fr: 'Débits mesurés (16 conseillés, séparés par ;)', en: 'Measured flows (16 advised, separated by ;)', unit: 'L/h', type: 'list', min: 0, max: 5000, required: true, long: true },
      num('nominal_lh', 'Débit nominal', 'Nominal flow', 'L/h', 0.1, 5000), num('pressure_bar', 'Pression', 'Pressure', 'bar', 0, 25, 0.5, 5),
    ],
    check: (v) => (Array.isArray(v.flows) && v.flows.length < 4 ? [issue('flows', 'Au moins 4 mesures sont nécessaires', 'At least 4 readings are needed')] : []),
    derive: (v) => { const u = uniformity(v.flows ?? []); return { du_pct: u?.du ?? null, cu_pct: u?.cu ?? null, mean_lh: u?.mean ?? null, rating: u?.rating ?? null }; },
  },
  {
    type: 'health', fr: 'État sanitaire', en: 'Plant health', icon: 'fa-bug',
    fields: [
      sel('category', 'Type', 'Type', [['disease', 'Maladie', 'Disease'], ['pest', 'Ravageur', 'Pest'], ['deficiency', 'Carence', 'Deficiency'], ['physiological', 'Trouble physiologique', 'Physiological disorder'], ['weed', 'Adventice', 'Weed'], ['none', 'Rien à signaler', 'Nothing to report']], true),
      txt('agent', 'Problème observé', 'Problem observed'), int('inspected', 'Plants inspectés', 'Plants inspected', '', 1, 1e6, 10), int('affected', 'Plants touchés', 'Plants affected', '', 0, 1e6),
      num('severity_pct', 'Sévérité (surface touchée)', 'Severity (area affected)', '%', 0, 100),
      sel('organ', 'Organe', 'Organ', [['leaf', 'Feuille', 'Leaf'], ['stem', 'Tige / tronc', 'Stem / trunk'], ['root', 'Racine', 'Root'], ['flower', 'Fleur', 'Flower'], ['fruit', 'Fruit', 'Fruit'], ['whole', 'Plante entière', 'Whole plant']]),
    ],
    check: (v) => (both(v, 'affected', 'inspected') && v.affected > v.inspected ? [issue('affected', 'Plus de plants touchés que de plants inspectés', 'More affected plants than inspected')] : []),
    derive: (v) => ({ incidence_pct: both(v, 'affected') && v.inspected > 0 ? (100 * v.affected) / v.inspected : null }),
  },
  {
    type: 'treatment', fr: 'Intervention phytosanitaire', en: 'Crop protection treatment', icon: 'fa-spray-can',
    fields: [
      txt('product', 'Produit', 'Product', true), txt('active', 'Matière active', 'Active ingredient'), txt('target', 'Cible', 'Target', true),
      num('dose', 'Dose par hectare', 'Dose per hectare', '', 0, 10000, undefined, undefined, true), sel('dose_unit', 'Unité de dose', 'Dose unit', [['L/ha', 'L/ha', 'L/ha'], ['kg/ha', 'kg/ha', 'kg/ha'], ['g/ha', 'g/ha', 'g/ha'], ['mL/ha', 'mL/ha', 'mL/ha']], true),
      num('area_m2', 'Surface traitée (vide = parcelle)', 'Treated area (blank = whole plot)', 'm²', 0.1, 1e8), num('spray_l_ha', 'Volume de bouillie', 'Spray volume', 'L/ha', 0, 10000, 50, 1500),
      int('phi_days', 'Délai avant récolte', 'Pre-harvest interval', 'j', 0, 365, undefined, undefined, true), num('reentry_h', 'Délai de rentrée', 'Re-entry interval', 'h', 0, 720), txt('operator', 'Applicateur', 'Operator'),
    ],
    derive: (v, c) => { const a = v.area_m2 ?? c.area_m2; return { product_used: a ? (v.dose * a) / 10_000 : null, water_l: a && v.spray_l_ha != null ? (v.spray_l_ha * a) / 10_000 : null }; },
  },
  {
    type: 'input', fr: 'Apport fertilisant', en: 'Fertilizer input', icon: 'fa-sack-xmark',
    fields: [
      txt('product', 'Produit', 'Product', true), num('quantity_kg', 'Quantité', 'Quantity', 'kg', 0, 1e6, undefined, undefined, true), num('area_m2', 'Surface (vide = parcelle)', 'Area (blank = whole plot)', 'm²', 0.1, 1e8),
      num('n_pct', 'N', 'N', '%', 0, 100), num('p2o5_pct', 'P₂O₅', 'P₂O₅', '%', 0, 100), num('k2o_pct', 'K₂O', 'K₂O', '%', 0, 100), num('cao_pct', 'CaO', 'CaO', '%', 0, 100), num('mgo_pct', 'MgO', 'MgO', '%', 0, 100),
      sel('method', 'Mode', 'Method', [['fertigation', 'Fertigation', 'Fertigation'], ['broadcast', 'Épandage', 'Broadcast'], ['localized', 'Localisé', 'Localized'], ['foliar', 'Foliaire', 'Foliar']]),
    ],
    check: (v) => ((v.n_pct ?? 0) + (v.p2o5_pct ?? 0) + (v.k2o_pct ?? 0) > 100 ? [issue('n_pct', 'N + P₂O₅ + K₂O dépasse 100 %', 'N + P₂O₅ + K₂O exceeds 100%')] : []),
    derive: (v, c) => { const a = v.area_m2 ?? c.area_m2, f = (p: any) => (a && p != null ? (v.quantity_kg * p) / 100 / (a / 10_000) : null); return { n_kg_ha: f(v.n_pct), p2o5_kg_ha: f(v.p2o5_pct), k2o_kg_ha: f(v.k2o_pct) }; },
  },
  {
    type: 'sensor', fr: 'Relevé de capteur', en: 'Sensor reading', icon: 'fa-tower-broadcast',
    fields: [txt('device', 'Capteur / station', 'Sensor / station', true), txt('metric', 'Mesure', 'Metric', true), num('value', 'Valeur', 'Value', '', -1e9, 1e9, undefined, undefined, true), txt('unit', 'Unité', 'Unit')],
  },
];

/** Labels and units of calculated values. */
export const DERIVED: Record<string, { fr: string; en: string; unit: string }> = {
  yield_t_ha: { fr: 'Rendement', en: 'Yield', unit: 't/ha' }, marketable_pct: { fr: 'Part commercialisable', en: 'Marketable share', unit: '%' }, fruit_g: { fr: 'Masse moyenne du fruit', en: 'Mean fruit mass', unit: 'g' },
  depth_mm: { fr: "Lame d'eau", en: 'Water depth', unit: 'mm' }, flow_m3h: { fr: 'Débit', en: 'Flow', unit: 'm³/h' }, drain_pct: { fr: 'Taux de drainage', en: 'Drain fraction', unit: '%' }, ec_delta: { fr: 'Écart EC drainage - apport', en: 'EC drain - supply', unit: 'mS/cm' },
  vpd_kpa: { fr: 'VPD', en: 'VPD', unit: 'kPa' }, gdd: { fr: 'Degrés-jours', en: 'Degree days', unit: '°C·j' }, texture: { fr: 'Texture USDA', en: 'USDA texture', unit: '' }, sar: { fr: 'SAR', en: 'SAR', unit: '' },
  du_pct: { fr: 'Uniformité DU', en: 'Uniformity DU', unit: '%' }, cu_pct: { fr: 'Uniformité CU', en: 'Uniformity CU', unit: '%' }, mean_lh: { fr: 'Débit moyen', en: 'Mean flow', unit: 'L/h' }, rating: { fr: 'Classement', en: 'Rating', unit: '' },
  incidence_pct: { fr: 'Incidence', en: 'Incidence', unit: '%' }, product_used: { fr: 'Produit utilisé (unité de dose)', en: 'Product used (dose unit)', unit: '' }, water_l: { fr: 'Eau de bouillie', en: 'Spray water', unit: 'L' },
  n_kg_ha: { fr: 'N apporté', en: 'N applied', unit: 'kg/ha' }, p2o5_kg_ha: { fr: 'P₂O₅ apporté', en: 'P₂O₅ applied', unit: 'kg/ha' }, k2o_kg_ha: { fr: 'K₂O apporté', en: 'K₂O applied', unit: 'kg/ha' },
};

export const formByType = (t: string): FormDef | null => FORMS.find((f) => f.type === t) ?? null;

/**
 * Reads a number written the French or English way: "1 234,5", "1234.5",
 * "1.234,5", "1,234.5". Returns NaN for anything that is not exactly a number.
 */
export function parseNumber(raw: unknown): number {
  if (typeof raw === 'number') return raw;
  let s = String(raw ?? '').trim().replace(/[\s  ]/g, '');
  const comma = s.lastIndexOf(','), dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (comma >= 0) s = s.replace(',', '.');
  return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? Number(s) : NaN;
}

export interface Validation { values: Values; derived: Record<string, number | string | null>; errors: Issue[]; flags: Issue[] }

/** Validates and completes one record. Runs in the browser and again on the server. */
export function validateRecord(type: string, raw: Values, ctx: Context = {}): Validation {
  const def = formByType(type), errors: Issue[] = [], flags: Issue[] = [], values: Values = {};
  if (!def) return { values, derived: {}, errors: [issue(null, 'Type de fiche inconnu', 'Unknown record type')], flags };
  for (const f of def.fields) {
    const r = raw?.[f.key];
    if (r == null || (typeof r === 'string' && !r.trim()) || (Array.isArray(r) && !r.length)) {
      if (f.required) errors.push(issue(f.key, `${f.fr} : obligatoire`, `${f.en}: required`));
      continue;
    }
    if (f.type === 'text') { values[f.key] = String(r).trim().slice(0, 500); continue; }
    if (f.type === 'select') {
      const s = String(r).trim().toLowerCase(), o = f.options!.find((x) => x.some((y) => y.toLowerCase() === s));
      if (o) values[f.key] = o[0]; else errors.push(issue(f.key, `${f.fr} : choix inconnu « ${String(r).slice(0, 40)} »`, `${f.en}: unknown choice "${String(r).slice(0, 40)}"`));
      continue;
    }
    const list = f.type === 'list' ? (Array.isArray(r) ? r : String(r).split(/[;\n|]+/).filter((x) => x.trim())) : [r];
    const n = list.slice(0, 500).map(parseNumber);
    if (n.some((x) => !Number.isFinite(x))) { errors.push(issue(f.key, `${f.fr} : nombre invalide`, `${f.en}: not a valid number`)); continue; }
    if (f.type === 'int' && !Number.isInteger(n[0])) { errors.push(issue(f.key, `${f.fr} : nombre entier attendu`, `${f.en}: whole number expected`)); continue; }
    if (n.some((x) => x < f.min! || x > f.max!)) { errors.push(issue(f.key, `${f.fr} : hors limites (${f.min} à ${f.max}${f.unit ? ' ' + f.unit : ''})`, `${f.en}: out of range (${f.min} to ${f.max}${f.unit ? ' ' + f.unit : ''})`)); continue; }
    values[f.key] = f.type === 'list' ? n : n[0];
    if (n.some((x) => (f.lo != null && x < f.lo) || (f.hi != null && x > f.hi))) flags.push(issue(f.key, `${f.fr} : valeur inhabituelle (${n.map((x) => String(x).replace('.', ',')).join(' ; ')}), à vérifier`, `${f.en}: unusual value (${n.join('; ')}), please check`));
  }
  if (def.oneOf && !errors.length && !def.oneOf.some((k) => values[k] != null)) errors.push(issue(null, 'Renseignez au moins une mesure', 'Enter at least one measurement'));
  errors.push(...(def.check?.(values) ?? []));
  const derived: Validation['derived'] = {};
  if (!errors.length && def.derive) for (const [k, v] of Object.entries(def.derive(values, ctx))) if (v != null && (typeof v !== 'number' || Number.isFinite(v))) derived[k] = typeof v === 'number' ? Number(v.toPrecision(8)) : v;
  return { values, derived, errors, flags };
}
