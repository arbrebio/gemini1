// Barèmes des salaires minima catégoriels — secteur agricole (Côte d'Ivoire).
//
// Sources (documents fournis par l'entreprise) :
//  - Barème officiel CGECI au 01/01/2015 (pages 35-38 et 57-61).
//  - Arrêté n° 0050/MEPS/CAB du 19 mai 2023 : revalorisation au 1er janvier 2023
//    de +11 % pour « Agricole, Élevage et Foresterie… » (n° 3) et
//    « Production agricole » (n° 4).
//  - Décret n° 2022-986 du 21/12/2022 : SMIG = 75 000 FCFA / mois
//    (432,7 FCFA / heure sur la base de 173,33 h).
//
// Valeur 2023 = valeur 2015 × 1,11, arrondie au franc, jamais inférieure au
// SMIG pour les grilles mensuelles. Les grilles journalières anciennes
// (01/01/98 ou 2015) sont toutes en dessous du SMIG : le moteur applique donc
// le plancher SMIG journalier (voir minimumMonthlyFor).

export const SMIG_MONTHLY_2023 = 75000;
export const SMIG_HOURLY_2023 = 432.7;
export const REVALORISATION_2023_AGRICOLE = 0.11;

export type PayUnit = 'mois' | 'jour' | 'heure';

export interface BaremeCategory {
  code: string;
  label?: string;
  /** Montant 2015 (ou 1998) tel qu'imprimé sur le barème CGECI. */
  base2015: number;
}

export interface Bareme {
  id: string;
  sector: string;
  label: string;
  unit: PayUnit;
  categories: BaremeCategory[];
}

const cats = (pairs: Array<[string, number, string?]>): BaremeCategory[] =>
  pairs.map(([code, base2015, label]) => ({ code, base2015, ...(label ? { label } : {}) }));

export const BAREMES: Bareme[] = [
  {
    id: 'prod_agricole_1',
    sector: 'Production agricole',
    label: 'Production agricole — Employés, maîtrises et cadres (grille 1)',
    unit: 'mois',
    categories: cats([
      ['1A', 60000, 'SMIG'], ['1B', 72518], ['2', 72940], ['3', 75922], ['4', 78578], ['5', 83676],
      ['6', 96017], ['7', 111984], ['8', 128660], ['9', 148410], ['10', 176917], ['11', 196343],
    ]),
  },
  {
    id: 'prod_agricole_2',
    sector: 'Production agricole',
    label: 'Production agricole — Employés, maîtrises et cadres (grille 2)',
    unit: 'mois',
    categories: cats([
      ['1A', 60000, 'SMIG'], ['1B', 71841], ['2', 72257], ['3', 75212], ['4', 77843], ['5', 82895],
      ['6', 95120], ['7', 110938], ['8', 127458], ['9', 147024], ['10', 175263], ['11', 194508],
    ]),
  },
  {
    id: 'agro_cadres',
    sector: 'Production agricole',
    label: 'Agro-industrie — Ingénieurs, cadres et assimilés',
    unit: 'mois',
    categories: cats([
      ['1A', 150124], ['1B', 172821], ['2A', 181516], ['2B', 206001], ['3A', 214140], ['3B', 321144],
    ]),
  },
  {
    id: 'agro_employes',
    sector: 'Production agricole',
    label: 'Agro-industrie — Employés',
    unit: 'mois',
    categories: cats([
      ['1', 60000, 'SMIG'], ['2', 73553], ['3', 74745], ['4', 80166], ['5', 95630], ['6', 108383], ['7A', 109518], ['7B', 117630],
    ]),
  },
  {
    id: 'agro_chauffeurs',
    sector: 'Production agricole',
    label: 'Agro-industrie — Chauffeurs (mensuel pour 173,33 h)',
    unit: 'mois',
    categories: cats([
      ['A', 68264, 'Voiture de tourisme, petit tracteur, véhicule < 3 t'],
      ['B', 71771, 'Poids lourd 3 à 5 t'],
      ['C', 74382, 'Poids lourd > 5 t ou semi-remorque'],
      ['D', 74927, 'Transport en commun'],
    ]),
  },
  {
    id: 'plantations_ouvriers',
    sector: 'Agricole, élevage et forestier',
    label: 'Plantations (autres que café, cacao, riz, coton) — Manœuvres et ouvriers (journalier)',
    unit: 'jour',
    categories: cats([
      ['1', 535], ['2', 779], ['3', 919], ['4A', 967], ['4B', 1003], ['5A', 1080], ['5B', 1151], ['6A', 1275], ['6B', 1361], ['7', 1456],
    ]),
  },
  {
    id: 'plantations_chauffeurs',
    sector: 'Agricole, élevage et forestier',
    label: 'Plantations (autres que café, cacao, riz, coton) — Chauffeurs (journalier)',
    unit: 'jour',
    categories: cats([['A', 1097], ['B', 1139], ['C', 1250]]),
  },
  {
    id: 'plantations_employes',
    sector: 'Agricole, élevage et forestier',
    label: 'Plantations (autres que café, cacao, riz, coton) — Employés (mensuel)',
    unit: 'mois',
    categories: cats([['1', 18838], ['2', 30823], ['3', 35378], ['4', 43286], ['5', 52371], ['6', 60355]]),
  },
  {
    id: 'cafe_cacao_ouvriers',
    sector: 'Agricole, élevage et forestier',
    label: 'Café, cacao, riz, coton — Manœuvres et ouvriers (journalier)',
    unit: 'jour',
    categories: cats([
      ['1', 416], ['2', 671], ['3', 783], ['4A', 812], ['4B', 846], ['5A', 942], ['5B', 994], ['6A', 1094], ['6B', 1204], ['7', 1271],
    ]),
  },
  {
    id: 'elevage_ouvriers',
    sector: 'Agricole, élevage et forestier',
    label: 'Élevage — Manœuvres et ouvriers (journalier)',
    unit: 'jour',
    categories: cats([
      ['1', 535], ['2', 808], ['3', 948], ['4A', 1065], ['4B', 1124], ['5A', 1201], ['5B', 1280], ['6A', 1430], ['6B', 1503], ['7', 1570],
    ]),
  },
  {
    id: 'elevage_employes',
    sector: 'Agricole, élevage et forestier',
    label: 'Élevage — Employés (mensuel)',
    unit: 'mois',
    categories: cats([['1', 18632], ['2', 31045], ['3', 35546], ['4', 42982], ['5', 52417], ['6', 60826]]),
  },
];

/** Jours ouvrables de référence par mois (semaine de 6 jours) pour comparer un salaire journalier au SMIG. */
export const WORKING_DAYS_PER_MONTH = 26;

export function findBareme(id: string | null | undefined): Bareme | undefined {
  return id ? BAREMES.find((b) => b.id === id) : undefined;
}

/** Valeur 2023 d'une catégorie (×1,11, arrondie) — avant plancher SMIG. */
export function revalued2023(base2015: number): number {
  return Math.round(base2015 * (1 + REVALORISATION_2023_AGRICOLE));
}

export interface CategoryMinimum {
  baremeId: string;
  category: string;
  unit: PayUnit;
  /** Valeur barème 2023 (×1,11) dans l'unité de la grille. */
  bareme2023: number;
  /** Minimum légal mensuel pour un mois complet (barème 2023 et jamais sous le SMIG). */
  monthlyMinimum: number;
  /** true quand le SMIG est plus élevé que la grille revalorisée. */
  smigApplies: boolean;
}

/** Salaire minimum mensuel légal pour une catégorie d'une grille (mois complet). */
export function minimumMonthlyFor(
  baremeId: string | null | undefined,
  category: string | null | undefined,
  smigMonthly = SMIG_MONTHLY_2023
): CategoryMinimum | null {
  const bareme = findBareme(baremeId);
  if (!bareme || !category) return null;
  const cat = bareme.categories.find((c) => c.code.toUpperCase() === category.trim().toUpperCase());
  if (!cat) return null;
  const bareme2023 = revalued2023(cat.base2015);
  const monthlyFromBareme = bareme.unit === 'jour' ? bareme2023 * WORKING_DAYS_PER_MONTH : bareme2023;
  return {
    baremeId: bareme.id,
    category: cat.code,
    unit: bareme.unit,
    bareme2023,
    monthlyMinimum: Math.max(monthlyFromBareme, smigMonthly),
    smigApplies: smigMonthly >= monthlyFromBareme,
  };
}
