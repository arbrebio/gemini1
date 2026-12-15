// Moteur de paie — assembles the full bulletin de paie line set (SAGE-equivalent).
// Pure function: no I/O, integer CFA, Math.round per line.

import type { ComputedSlip, PayslipLine, PayrollRules, ProfileInput, SlipVariables } from './types';
import { computeITS } from './its';
import { computeAccidentTravail, computeCMU, computePrestationsFamiliales, computeRetraite } from './cnps';
import { normalizeRules, LEGAL_MONTHLY_HOURS } from './rules';
import { primeAncienneteRate } from './seniority';
import { WORKING_DAYS_PER_MONTH } from './baremes';

const PCT = (rate: number) => Math.round(rate * 10000) / 100; // 0.063 → 6.3
const fmt = (n: number) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

export interface PayslipComputationInput {
  profile: ProfileInput;
  rules: PayrollRules;
  /** Days paid over the 30-day SAGE convention (default 30 = full month). Overridden by variables.days_worked. */
  daysWorked?: number;
  /** Éléments variables du mois (jours, heures, heures sup., primes, avances). */
  variables?: SlipVariables;
}

const OVERTIME_LINES = [
  { key: 'hs15', code: '200', label: 'Heures sup. à 15 %' },
  { key: 'hs50', code: '201', label: 'Heures sup. à 50 %' },
  { key: 'hs75', code: '202', label: 'Heures sup. à 75 % (nuit / dimanche / férié)' },
  { key: 'hs100', code: '203', label: 'Heures sup. à 100 % (nuit dimanche / férié)' },
] as const;

export function computePayslip(input: PayslipComputationInput): ComputedSlip {
  const { profile } = input;
  const rules = normalizeRules(input.rules);
  const v = input.variables || {};
  const warnings: string[] = [];
  const payBasis = profile.payBasis || 'Mensuel';
  const monthlyHours = profile.monthlyHours || rules.monthly_hours || LEGAL_MONTHLY_HOURS;
  const unitRate = Math.max(0, Number(profile.unitRate) || 0);

  // Days / hours actually paid this month
  const daysWorked = Math.max(0, Math.min(31, Number(v.days_worked ?? input.daysWorked ?? (payBasis === 'Journalier' ? WORKING_DAYS_PER_MONTH : 30))));
  const hoursWorked = Math.max(0, Number(v.hours_worked ?? monthlyHours));
  // Mensuel: prorata on the 30-day convention. Journalier/Horaire: share of a full month (for transport, CMU…).
  const prorata =
    payBasis === 'Journalier' ? Math.min(1, daysWorked / WORKING_DAYS_PER_MONTH)
    : payBasis === 'Horaire' ? Math.min(1, hoursWorked / monthlyHours)
    : Math.min(1, daysWorked / 30);

  const lines: PayslipLine[] = [];

  // 1. Gains imposables → Total Brut
  let baseSalary: number;
  if (payBasis === 'Journalier') {
    baseSalary = Math.round(unitRate * daysWorked);
    lines.push({ code: '100', label: 'Salaire de base (journalier)', nombre: daysWorked, base: unitRate, salarial: { gain: baseSalary }, kind: 'gain' });
  } else if (payBasis === 'Horaire') {
    baseSalary = Math.round(unitRate * hoursWorked);
    lines.push({ code: '100', label: 'Salaire de base (horaire)', nombre: Math.round(hoursWorked * 100) / 100, base: unitRate, salarial: { gain: baseSalary }, kind: 'gain' });
  } else {
    baseSalary = Math.round(profile.baseSalary * Math.min(daysWorked, 30) / 30);
    if (baseSalary > 0 || profile.baseSalary > 0) {
      lines.push({ code: '100', label: 'Salaire de base', nombre: Math.min(daysWorked, 30), base: baseSalary, salarial: { gain: baseSalary }, kind: 'gain' });
    }
  }

  // Prime d'ancienneté: % du salaire minimum de la catégorie (Convention collective
  // interprofessionnelle). Sans catégorie connue, calculée sur le salaire de base.
  const seniorityRate = profile.primeAnciennete === false ? 0 : primeAncienneteRate(profile.seniorityYears || 0, rules.prime_anciennete);
  const primeBase = profile.minimumMonthly ? Math.round(profile.minimumMonthly * prorata) : baseSalary;
  if (seniorityRate > 0 && primeBase > 0) {
    const prime = Math.round(primeBase * seniorityRate);
    lines.push({ code: '120', label: "Prime d'ancienneté", nombre: profile.seniorityYears, base: primeBase, salarial: { taux: PCT(seniorityRate), gain: prime }, kind: 'gain' });
  }

  const sursalaire = Math.round(profile.sursalaire * prorata);
  if (sursalaire > 0) {
    lines.push({ code: '190', label: 'Sursalaire', nombre: payBasis === 'Mensuel' ? Math.min(daysWorked, 30) : undefined, base: sursalaire, salarial: { gain: sursalaire }, kind: 'gain' });
  }

  // Heures supplémentaires: taux horaire = (salaire de base + sursalaire) / horaire mensuel
  const hourlyRate =
    payBasis === 'Horaire' ? unitRate
    : payBasis === 'Journalier' ? unitRate / (monthlyHours / WORKING_DAYS_PER_MONTH)
    : (profile.baseSalary + profile.sursalaire) / monthlyHours;
  let overtimeHours = 0;
  for (const ot of OVERTIME_LINES) {
    const hours = Math.max(0, Number(v.overtime?.[ot.key]) || 0);
    if (!hours) continue;
    overtimeHours += hours;
    const rate = hourlyRate * (1 + rules.overtime_rates[ot.key]);
    const amount = Math.round(hours * rate);
    lines.push({ code: ot.code, label: ot.label, nombre: hours, base: Math.round(rate * 100) / 100, salarial: { gain: amount }, kind: 'gain' });
  }

  const taxableExtras = (profile.extraLines || []).filter((l) => l.taxable);
  for (const extra of taxableExtras) {
    const amount = Math.round(extra.amount);
    lines.push({ code: extra.code, label: extra.label, base: amount, salarial: { gain: amount }, kind: 'gain' });
  }
  (v.primes || []).filter((p) => p.taxable).forEach((p, i) => {
    const amount = Math.round(Number(p.amount) || 0);
    if (amount > 0) lines.push({ code: String(300 + i), label: p.label, base: amount, salarial: { gain: amount }, kind: 'gain' });
  });

  // Transport: exonéré jusqu'au plafond légal, l'excédent est imposable
  const transportFull = Math.round(profile.transportAllowance * prorata);
  const cap = rules.transport_exempt_cap;
  const transportExempt = cap != null ? Math.min(transportFull, Math.round(cap * prorata)) : transportFull;
  const transportTaxable = transportFull - transportExempt;
  if (transportTaxable > 0) {
    lines.push({ code: '10210', label: 'Indemnité de transport (part imposable)', base: transportTaxable, salarial: { gain: transportTaxable }, kind: 'gain' });
  }

  const brut = lines.reduce((sum, l) => sum + (l.salarial?.gain || 0), 0);
  const brutImposable = brut;

  // 2. ITS (Impôt unique sur salaire) — barème progressif − RICF
  const its = computeITS(brutImposable, profile.partsIgr, rules);
  lines.push({
    code: '5250', label: 'Impot unique sur salaire (IUS)', base: brutImposable,
    salarial: { retenue: its.net, affectsNet: true },
    patronal: { taux: 0, retenue: 0 },
    kind: 'cotisation',
  });

  // 3. Taxes patronales sur salaires (FDFP + ITS patronal)
  const taxeApprentissage = Math.round(brut * rules.taxe_apprentissage_rate);
  const fpc = Math.round(brut * rules.fpc_rate);
  const fpcRegul = Math.round(brut * rules.fpc_regularisation_rate);
  const itsPatronal = Math.round(brut * rules.its_patronal_rate);
  lines.push({ code: '15900', label: "Taxe d'Apprentissage", base: brut, patronal: { taux: PCT(rules.taxe_apprentissage_rate), retenue: taxeApprentissage }, kind: 'cotisation' });
  lines.push({ code: '16000', label: 'Taxe Format Prof. Continue', base: brut, patronal: { taux: PCT(rules.fpc_rate), retenue: fpc }, kind: 'cotisation' });
  lines.push({ code: '16010', label: 'FPC à régulariser 31.12', base: brut, patronal: { taux: PCT(rules.fpc_regularisation_rate), retenue: fpcRegul }, kind: 'cotisation' });

  // 4. CNPS
  const pf = computePrestationsFamiliales(brut, rules);
  const at = computeAccidentTravail(brut, rules);
  const retraite = computeRetraite(brut, rules);
  lines.push({ code: '15300', label: 'Prestations Familiales', base: pf.base, patronal: { taux: PCT(rules.prestations_familiales.rate), retenue: pf.employer }, kind: 'cotisation' });
  lines.push({ code: '15400', label: 'Accident du Travail', base: at.base, patronal: { taux: PCT(rules.accident_travail.rate), retenue: at.employer }, kind: 'cotisation' });
  lines.push({
    code: '15200', label: 'Régime de Retraite', base: retraite.base,
    salarial: { taux: PCT(rules.cnps_retraite.employee_rate), retenue: retraite.employee, affectsNet: true },
    patronal: { taux: PCT(rules.cnps_retraite.employer_rate), retenue: retraite.employer },
    kind: 'cotisation',
  });

  // 5. CMU — shown on the slip; employee share NOT counted in the net (SAGE behavior)
  const cmu = computeCMU(profile.cmuDependents, rules);
  lines.push({
    code: '15250', label: 'Cotisation CMU 50 %', nombre: 1, base: cmu.worker.base,
    salarial: { taux: 50, retenue: cmu.worker.employee, affectsNet: false },
    patronal: { taux: 50, retenue: cmu.worker.employer },
    kind: 'cotisation',
  });
  if (cmu.dependents.count > 0) {
    lines.push({
      code: '15260', label: 'Cotisation CMU 100 %', nombre: cmu.dependents.count, base: cmu.dependents.base,
      salarial: { taux: 0, retenue: 0, affectsNet: false },
      patronal: { taux: 100, retenue: cmu.dependents.employer },
      kind: 'cotisation',
    });
  }

  // 6. ITS Patronal (after CNPS block on the SAGE slip)
  lines.push({ code: '15660', label: 'ITS Patronal', base: brut, patronal: { taux: PCT(rules.its_patronal_rate), retenue: itsPatronal }, kind: 'cotisation' });

  // Totals
  const cotisationsSalariales = lines.reduce(
    (sum, l) => sum + (l.salarial?.affectsNet !== false ? l.salarial?.retenue || 0 : 0), 0);
  const cotisationsPatronales = lines.reduce((sum, l) => sum + (l.patronal?.retenue || 0), 0);

  // 7. Gains non imposables (après cotisations)
  if (transportExempt > 0) {
    lines.push({ code: '10200', label: 'Indemnité de Transport', base: transportExempt, salarial: { gain: transportExempt }, kind: 'gain_non_imposable' });
  }
  const nonTaxableExtras = (profile.extraLines || []).filter((l) => !l.taxable);
  for (const extra of nonTaxableExtras) {
    const amount = Math.round(extra.amount);
    lines.push({ code: extra.code, label: extra.label, base: amount, salarial: { gain: amount }, kind: 'gain_non_imposable' });
  }
  (v.primes || []).filter((p) => !p.taxable).forEach((p, i) => {
    const amount = Math.round(Number(p.amount) || 0);
    if (amount > 0) lines.push({ code: String(10300 + i), label: p.label, base: amount, salarial: { gain: amount }, kind: 'gain_non_imposable' });
  });
  const gainsNonImposables = lines
    .filter((l) => l.kind === 'gain_non_imposable')
    .reduce((sum, l) => sum + (l.salarial?.gain || 0), 0);

  // 8. Avances / acomptes retenus après le net
  let autresRetenues = 0;
  (v.retenues || []).forEach((r, i) => {
    const amount = Math.round(Number(r.amount) || 0);
    if (amount <= 0) return;
    autresRetenues += amount;
    lines.push({ code: String(9000 + i), label: r.label, base: amount, salarial: { retenue: amount }, kind: 'gain_non_imposable' });
  });

  // 9. Net à payer
  const netAPayer = brut - cotisationsSalariales + gainsNonImposables - autresRetenues;

  // 10. Contrôles légaux (non bloquants)
  const fullMonthPay =
    payBasis === 'Journalier' ? unitRate * WORKING_DAYS_PER_MONTH
    : payBasis === 'Horaire' ? unitRate * monthlyHours
    : profile.baseSalary;
  const legalMinimum = Math.max(profile.minimumMonthly || 0, rules.smig_monthly);
  if (fullMonthPay > 0 && fullMonthPay < legalMinimum) {
    const what = profile.minimumMonthly && profile.minimumMonthly >= rules.smig_monthly ? 'au minimum de sa catégorie (barème 2023)' : 'au SMIG';
    warnings.push(`Salaire de base pour un mois complet (${fmt(fullMonthPay)} F) inférieur ${what} : ${fmt(legalMinimum)} F.`);
  }
  if (netAPayer < 0) warnings.push('Le net à payer est négatif : vérifiez les avances et acomptes.');

  return {
    lines,
    its,
    totals: {
      brut,
      brutImposable,
      totalGains: brut + gainsNonImposables,
      gainsNonImposables,
      cotisationsSalariales,
      cotisationsPatronales,
      avantagesNature: 0,
      heuresTravaillees: Math.round((payBasis === 'Horaire' ? hoursWorked : monthlyHours * prorata) * 100) / 100,
      heuresSupplementaires: Math.round(overtimeHours * 100) / 100,
      autresRetenues,
      netAPayer,
    },
    warnings,
  };
}
