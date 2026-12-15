// Paie secteur agricole : simulateur ITS (Excel fourni), barèmes 2023,
// prime d'ancienneté, heures supplémentaires, journaliers, transport, avances.

import { describe, expect, it } from 'vitest';
import {
  computeITS,
  computePartsIgr,
  computePayslip,
  minimumMonthlyFor,
  primeAncienneteRate,
  revalued2023,
  type PayrollRules,
} from '../index';

const RULES: PayrollRules = {
  its_brackets: [
    { upTo: 75000, rate: 0 },
    { upTo: 240000, rate: 0.16 },
    { upTo: 800000, rate: 0.21 },
    { upTo: 2400000, rate: 0.24 },
    { upTo: 8000000, rate: 0.28 },
    { upTo: null, rate: 0.32 },
  ],
  ricf_per_half_share: 5500,
  ricf_cap: 44000,
  cnps_retraite: { employee_rate: 0.063, employer_rate: 0.077, ceiling: 3375000 },
  prestations_familiales: { rate: 0.0575, ceiling: 75000 },
  accident_travail: { rate: 0.02, ceiling: 75000 },
  taxe_apprentissage_rate: 0.004,
  fpc_rate: 0.006,
  fpc_regularisation_rate: 0.006,
  its_patronal_rate: 0.012,
  cmu_unit: 1000,
  monthly_hours: 173.33,
};

const base = { baseSalary: 0, sursalaire: 0, transportAllowance: 0, partsIgr: 1, cmuDependents: 0 };
const line = (slip: ReturnType<typeof computePayslip>, code: string) => slip.lines.find((l) => l.code === code);

describe('ITS — cas du simulateur Excel « SIMULATEUR REFORME ITS »', () => {
  // L'Excel retire 1 F à chaque borne (75 001, 240 001…) : écart < 1 F, arrondi au franc.
  it.each([
    [1032886, 3.5, 172392.03],
    [240000, 1, 26399.84],
    [240000, 1.5, 20899.84],
  ])('brut %i, %s part(s) → %d', (brut, parts, excel) => {
    const its = computeITS(brut, parts, RULES).net;
    expect(Math.abs(its - excel)).toBeLessThan(1);
  });

  it('crédit d\'impôt du simulateur : 1 part = 0 … 5 parts = 44 000', () => {
    const table: Array<[number, number]> = [[1, 0], [1.5, 5500], [2, 11000], [2.5, 16500], [3, 22000], [3.5, 27500], [4, 33000], [4.5, 38500], [5, 44000]];
    for (const [parts, credit] of table) expect(computeITS(1000000, parts, RULES).ricf).toBe(credit);
  });
});

describe('Parts IGR (quotient familial)', () => {
  it.each([
    ['celibataire', 0, 1],
    ['celibataire', 1, 2],
    ['celibataire', 3, 3],
    ['marie', 0, 2],
    ['marie', 1, 2.5],
    ['marie', 4, 4],
    ['marie', 8, 5],
    ['veuf', 0, 1],
    ['veuf', 2, 3],
    ['divorce', 2, 2.5],
  ] as const)('%s avec %i enfant(s) → %s parts', (status, children, parts) => {
    expect(computePartsIgr(status, children)).toBe(parts);
  });
});

describe('Barèmes 2023 (barème 2015 × 1,11, plancher SMIG 75 000)', () => {
  it('Production agricole grille 1 : catégorie 5 = 83 676 × 1,11', () => {
    expect(revalued2023(83676)).toBe(92880);
    expect(minimumMonthlyFor('prod_agricole_1', '5')?.monthlyMinimum).toBe(92880);
  });

  it('catégorie 1A (ancien SMIG 60 000) → SMIG 75 000', () => {
    const m = minimumMonthlyFor('prod_agricole_1', '1a');
    expect(m?.monthlyMinimum).toBe(75000);
    expect(m?.smigApplies).toBe(true);
  });

  it('agro-industrie cadres 3B = 356 470', () => {
    expect(minimumMonthlyFor('agro_cadres', '3B')?.monthlyMinimum).toBe(356470);
  });

  it('ouvriers journaliers des plantations : grille sous le SMIG → SMIG', () => {
    const m = minimumMonthlyFor('plantations_ouvriers', '7');
    expect(m?.bareme2023).toBe(1616);
    expect(m?.monthlyMinimum).toBe(75000);
  });

  it('catégorie inconnue → pas de minimum', () => {
    expect(minimumMonthlyFor('prod_agricole_1', '99')).toBeNull();
  });
});

describe("Prime d'ancienneté", () => {
  it('taux : 0 avant 2 ans, 2 % à 2 ans, +1 %/an, plafond 25 %', () => {
    expect(primeAncienneteRate(1)).toBe(0);
    expect(primeAncienneteRate(2)).toBe(0.02);
    expect(primeAncienneteRate(5)).toBe(0.05);
    expect(primeAncienneteRate(40)).toBe(0.25);
  });

  it('ajoutée au brut imposable (5 ans → 5 % du salaire de base)', () => {
    const slip = computePayslip({ profile: { ...base, baseSalary: 200000, seniorityYears: 5 }, rules: RULES });
    expect(line(slip, '120')?.salarial?.gain).toBe(10000);
    expect(slip.totals.brut).toBe(210000);
  });

  it('calculée sur le minimum de la catégorie, pas sur tout le salaire', () => {
    const slip = computePayslip({ profile: { ...base, baseSalary: 300000, seniorityYears: 5, minimumMonthly: 92880 }, rules: RULES });
    expect(line(slip, '120')?.base).toBe(92880);
    expect(line(slip, '120')?.salarial?.gain).toBe(4644);
  });

  it('désactivable par salarié', () => {
    const slip = computePayslip({ profile: { ...base, baseSalary: 200000, seniorityYears: 5, primeAnciennete: false }, rules: RULES });
    expect(line(slip, '120')).toBeUndefined();
  });
});

describe('Heures supplémentaires', () => {
  it('taux horaire = (base + sursalaire) / 173,33 h, majorations 15 / 50 / 75 / 100 %', () => {
    const slip = computePayslip({
      profile: { ...base, baseSalary: 173330 },
      rules: RULES,
      variables: { overtime: { hs15: 4, hs50: 2, hs75: 1, hs100: 1 } },
    });
    expect(line(slip, '200')?.salarial?.gain).toBe(4600);
    expect(line(slip, '201')?.salarial?.gain).toBe(3000);
    expect(line(slip, '202')?.salarial?.gain).toBe(1750);
    expect(line(slip, '203')?.salarial?.gain).toBe(2000);
    expect(slip.totals.brut).toBe(173330 + 11350);
    expect(slip.totals.heuresSupplementaires).toBe(8);
  });

  it('exploitation agricole à 48 h/semaine : horaire de référence 208 h', () => {
    const slip = computePayslip({
      profile: { ...base, baseSalary: 208000, monthlyHours: 208 },
      rules: RULES,
      variables: { overtime: { hs15: 10 } },
    });
    expect(line(slip, '200')?.salarial?.gain).toBe(11500);
    expect(slip.totals.heuresTravaillees).toBe(208);
  });
});

describe('Jours travaillés, journaliers et horaires', () => {
  it('mensuel : absence → salaire proratisé sur 30 jours', () => {
    const slip = computePayslip({ profile: { ...base, baseSalary: 150000, transportAllowance: 30000 }, rules: RULES, variables: { days_worked: 20 } });
    expect(line(slip, '100')?.salarial?.gain).toBe(100000);
    expect(line(slip, '10200')?.salarial?.gain).toBe(20000);
  });

  it('journalier : taux × jours travaillés', () => {
    const slip = computePayslip({ profile: { ...base, payBasis: 'Journalier', unitRate: 3000 }, rules: RULES, variables: { days_worked: 22 } });
    expect(line(slip, '100')?.salarial?.gain).toBe(66000);
    expect(slip.warnings).toEqual([]);
  });

  it('journalier sous le SMIG → avertissement', () => {
    const slip = computePayslip({ profile: { ...base, payBasis: 'Journalier', unitRate: 2500 }, rules: RULES, variables: { days_worked: 26 } });
    expect(slip.warnings.join(' ')).toMatch(/SMIG/);
  });

  it('horaire : taux × heures', () => {
    const slip = computePayslip({ profile: { ...base, payBasis: 'Horaire', unitRate: 450 }, rules: RULES, variables: { hours_worked: 160 } });
    expect(line(slip, '100')?.salarial?.gain).toBe(72000);
    expect(slip.totals.heuresTravaillees).toBe(160);
  });
});

describe('Contrôle du minimum catégoriel', () => {
  it('salaire sous le minimum de la catégorie → avertissement', () => {
    const slip = computePayslip({ profile: { ...base, baseSalary: 85000, minimumMonthly: 92880 }, rules: RULES });
    expect(slip.warnings[0]).toMatch(/au minimum de sa catégorie/);
  });

  it('salaire conforme → aucun avertissement', () => {
    const slip = computePayslip({ profile: { ...base, baseSalary: 95000, minimumMonthly: 92880 }, rules: RULES });
    expect(slip.warnings).toEqual([]);
  });
});

describe('Transport, primes du mois et avances', () => {
  it('plafond exonéré : l\'excédent devient imposable', () => {
    const slip = computePayslip({ profile: { ...base, baseSalary: 200000, transportAllowance: 50000 }, rules: { ...RULES, transport_exempt_cap: 30000 } });
    expect(line(slip, '10200')?.salarial?.gain).toBe(30000);
    expect(line(slip, '10210')?.salarial?.gain).toBe(20000);
    expect(slip.totals.brut).toBe(220000);
  });

  it('sans plafond (réglage SAGE actuel) : transport entièrement exonéré', () => {
    const slip = computePayslip({ profile: { ...base, baseSalary: 200000, transportAllowance: 50000 }, rules: RULES });
    expect(line(slip, '10210')).toBeUndefined();
    expect(slip.totals.brut).toBe(200000);
  });

  it('prime du mois imposable + prime non imposable + avance retenue sur le net', () => {
    const slip = computePayslip({
      profile: { ...base, baseSalary: 200000 },
      rules: RULES,
      variables: {
        primes: [{ label: 'Prime de récolte', amount: 25000, taxable: true }, { label: 'Prime de panier', amount: 5000, taxable: false }],
        retenues: [{ label: 'Avance sur salaire', amount: 40000 }],
      },
    });
    expect(slip.totals.brut).toBe(225000);
    expect(slip.totals.autresRetenues).toBe(40000);
    const its = computeITS(225000, 1, RULES).net;
    const retraite = Math.round(225000 * 0.063);
    expect(slip.totals.netAPayer).toBe(225000 - its - retraite + 5000 - 40000);
  });
});
