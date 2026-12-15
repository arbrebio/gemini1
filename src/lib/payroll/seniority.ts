// Ancienneté — computed from the seniority date to the end of the pay period.

export interface Seniority {
  years: number;
  months: number;
  label: string; // "2 an(s) et 0 mois"
}

export function computeAnciennete(seniorityDate: Date, periodEnd: Date): Seniority {
  let years = periodEnd.getFullYear() - seniorityDate.getFullYear();
  let months = periodEnd.getMonth() - seniorityDate.getMonth();
  // A month only counts once its anniversary day is reached
  // (SAGE: 01/06/23 → période 30/06/25 = "2 an(s) et 0 mois").
  if (periodEnd.getDate() < seniorityDate.getDate()) months -= 1;
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  if (years < 0) return { years: 0, months: 0, label: '0 an(s) et 0 mois' };
  return { years, months, label: `${years} an(s) et ${months} mois` };
}

import type { PrimeAncienneteRule } from './types';

const DEFAULT_RULE: PrimeAncienneteRule = { enabled: true, min_years: 2, start_rate: 0.02, step_rate: 0.01, max_rate: 0.25 };

/** Taux de la prime d'ancienneté : 2 % après 2 ans, +1 % par année complète, plafond 25 %. */
export function primeAncienneteRate(fullYears: number, rule: PrimeAncienneteRule = DEFAULT_RULE): number {
  if (!rule.enabled || fullYears < rule.min_years) return 0;
  const rate = rule.start_rate + (fullYears - rule.min_years) * rule.step_rate;
  return Math.round(Math.min(rate, rule.max_rate) * 10000) / 10000;
}

/**
 * Prime d'ancienneté (Convention collective interprofessionnelle, art. 55) :
 * pourcentage du salaire de base catégoriel, soumise à l'ITS et à la CNPS.
 */
export function computePrimeAnciennete(baseSalary: number, fullYears: number, rule: PrimeAncienneteRule = DEFAULT_RULE): number {
  return Math.round(baseSalary * primeAncienneteRate(fullYears, rule));
}
