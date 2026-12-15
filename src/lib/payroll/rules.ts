// Default values for the payroll rules added after the first release.
// Settings stored before these keys existed keep working: normalizeRules()
// fills in whatever is missing, so no data migration is needed for rules.

import type { OvertimeRates, PayrollRules, PrimeAncienneteRule } from './types';
import { SMIG_MONTHLY_2023 } from './baremes';

export const DEFAULT_PRIME_ANCIENNETE: PrimeAncienneteRule = {
  enabled: true,
  min_years: 2,
  start_rate: 0.02,
  step_rate: 0.01,
  max_rate: 0.25,
};

export const DEFAULT_OVERTIME_RATES: OvertimeRates = { hs15: 0.15, hs50: 0.5, hs75: 0.75, hs100: 1 };

/** Horaire légal : 40 h/semaine = 173,33 h/mois. */
export const LEGAL_MONTHLY_HOURS = 173.33;
/** Exploitations agricoles : 48 h/semaine (2 400 h/an) = 208 h/mois. */
export const AGRICULTURAL_MONTHLY_HOURS = 208;

export function normalizeRules(rules: PayrollRules): Required<PayrollRules> {
  return {
    ...rules,
    smig_monthly: rules.smig_monthly ?? SMIG_MONTHLY_2023,
    prime_anciennete: { ...DEFAULT_PRIME_ANCIENNETE, ...(rules.prime_anciennete || {}) },
    overtime_rates: { ...DEFAULT_OVERTIME_RATES, ...(rules.overtime_rates || {}) },
    transport_exempt_cap: rules.transport_exempt_cap ?? null,
  } as Required<PayrollRules>;
}
