// Nombre de parts IGR (quotient familial) — Code général des impôts, Côte d'Ivoire.
//
//   Célibataire, divorcé ou veuf sans enfant à charge ........ 1
//   Marié sans enfant à charge ............................... 2
//   Célibataire ou divorcé avec n enfant(s) à charge ......... 1,5 + 0,5 × n
//   Marié ou veuf avec n enfant(s) à charge .................. 2 + 0,5 × n
//   Plafond ................................................... 5 parts
//
// Le nombre de parts fixe la réduction d'impôt pour charges de famille (RICF)
// de l'ITS : 5 500 F par demi-part au-delà de la première (plafond 44 000 F).

export type MaritalStatus = 'celibataire' | 'marie' | 'divorce' | 'veuf';

export const MARITAL_STATUS_LABELS: Record<MaritalStatus, string> = {
  celibataire: 'Célibataire',
  marie: 'Marié(e)',
  divorce: 'Divorcé(e)',
  veuf: 'Veuf / veuve',
};

export function computePartsIgr(status: MaritalStatus | null | undefined, childrenCount: number | null | undefined): number {
  const n = Math.max(0, Math.floor(Number(childrenCount) || 0));
  let parts: number;
  if (status === 'marie') parts = 2 + 0.5 * n;
  else if (status === 'veuf') parts = n > 0 ? 2 + 0.5 * n : 1;
  else parts = n > 0 ? 1.5 + 0.5 * n : 1; // célibataire, divorcé, inconnu
  return Math.min(parts, 5);
}
