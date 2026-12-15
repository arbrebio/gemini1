// Types for the Ivorian payroll engine (bulletin de paie).
// All money amounts are integer CFA francs unless stated otherwise.

export interface ItsBracket {
  /** Upper bound of the bracket in CFA (null = no upper bound). */
  upTo: number | null;
  rate: number;
}

export interface PayrollRules {
  its_brackets: ItsBracket[];
  /** RICF: réduction d'impôt pour charges de famille, per half-share above 1 part. */
  ricf_per_half_share: number;
  ricf_cap: number;
  cnps_retraite: { employee_rate: number; employer_rate: number; ceiling: number };
  prestations_familiales: { rate: number; ceiling: number };
  accident_travail: { rate: number; ceiling: number };
  taxe_apprentissage_rate: number;
  fpc_rate: number;
  fpc_regularisation_rate: number;
  its_patronal_rate: number;
  /** CMU: cotisation per covered person per month. */
  cmu_unit: number;
  monthly_hours: number;
  /** SMIG mensuel (75 000 F depuis le 1er janvier 2023). */
  smig_monthly?: number;
  /** Prime d'ancienneté (Convention collective interprofessionnelle). */
  prime_anciennete?: PrimeAncienneteRule;
  /** Majorations des heures supplémentaires (décret 96-203). */
  overtime_rates?: OvertimeRates;
  /** Plafond exonéré de l'indemnité de transport (null = totalement exonérée, comme SAGE). */
  transport_exempt_cap?: number | null;
}

export interface PrimeAncienneteRule {
  enabled: boolean;
  /** Années complètes avant la première prime (2). */
  min_years: number;
  /** Taux à min_years (0,02). */
  start_rate: number;
  /** Taux ajouté par année complète supplémentaire (0,01). */
  step_rate: number;
  /** Taux maximal (0,25). */
  max_rate: number;
}

export interface OvertimeRates {
  /** 41e à 46e heure (jour ouvrable). */
  hs15: number;
  /** Au-delà de la 46e heure. */
  hs50: number;
  /** Nuit, ou dimanche / jour férié de jour. */
  hs75: number;
  /** Dimanche / jour férié de nuit. */
  hs100: number;
}

export type PayBasis = 'Mensuel' | 'Journalier' | 'Horaire';

/** Éléments variables du mois, saisis sur le brouillon du bulletin (comme dans SAGE). */
export interface SlipVariables {
  /** Mensuel : jours payés sur 30. Journalier : jours travaillés. */
  days_worked?: number | null;
  /** Horaire : heures normales travaillées dans le mois. */
  hours_worked?: number | null;
  overtime?: Partial<Record<keyof OvertimeRates, number>>;
  /** Primes ou indemnités du mois seulement. */
  primes?: Array<{ label: string; amount: number; taxable: boolean }>;
  /** Avances, acomptes, prêts… retenus après le net. */
  retenues?: Array<{ label: string; amount: number }>;
}

export interface ExtraLine {
  code: string;
  label: string;
  amount: number;
  /** true → included in brut imposable; false → paid after cotisations (like transport). */
  taxable: boolean;
}

export interface ProfileInput {
  baseSalary: number;
  sursalaire: number;
  transportAllowance: number;
  partsIgr: number;
  cmuDependents: number;
  extraLines?: ExtraLine[];
  /** Mensuel (défaut), Journalier ou Horaire. */
  payBasis?: PayBasis;
  /** Taux journalier ou horaire (Journalier / Horaire). */
  unitRate?: number;
  /** Horaire mensuel de référence : 173,33 h (40 h/sem.) ou 208 h (48 h/sem., exploitations agricoles). */
  monthlyHours?: number;
  /** Années complètes d'ancienneté à la fin de la période (prime d'ancienneté). */
  seniorityYears?: number;
  /** false → pas de prime d'ancienneté pour ce salarié. */
  primeAnciennete?: boolean;
  /** Salaire minimum catégoriel mensuel (barème 2023) pour le contrôle légal. */
  minimumMonthly?: number | null;
}

export interface PayslipLinePart {
  /** Display rate as a percentage (e.g. 6.3 → "6,30"). */
  taux?: number;
  gain?: number;
  retenue?: number;
}

export interface PayslipLine {
  code: string;
  label: string;
  nombre?: number;
  base: number;
  salarial?: PayslipLinePart & {
    /** false → shown on the slip but NOT counted in Total Cotisations salariales / net (SAGE behavior for CMU). */
    affectsNet?: boolean;
  };
  patronal?: PayslipLinePart;
  /** Marks rendering sections: 'gain' | 'cotisation' | 'gain_non_imposable'. */
  kind: 'gain' | 'cotisation' | 'gain_non_imposable';
}

export interface PayslipTotals {
  /** Total Brut = brut imposable (gains soumis). */
  brut: number;
  brutImposable: number;
  totalGains: number;
  gainsNonImposables: number;
  cotisationsSalariales: number;
  cotisationsPatronales: number;
  avantagesNature: number;
  heuresTravaillees: number;
  heuresSupplementaires: number;
  /** Avances / acomptes retenus après le net (0 si aucun). */
  autresRetenues?: number;
  netAPayer: number;
}

export interface ComputedSlip {
  lines: PayslipLine[];
  totals: PayslipTotals;
  its: { gross: number; ricf: number; net: number };
  /** Contrôles légaux non bloquants (minimum catégoriel, SMIG…). */
  warnings: string[];
}

export interface Cumuls {
  totalGains: number;
  chargesSalariales: number;
  chargesPatronales: number;
  avantagesNature: number;
  brutImposable: number;
  heuresTravaillees: number;
  heuresSupplementaires: number;
  netAPayer: number;
}
