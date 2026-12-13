/** Readable text for record values, shared by the record list and reports. */
import { esc, fmt, L, pick } from './core';
import { DERIVED, formByType } from '../../lib/agronomy/forms';

const RATING: Record<string, { fr: string; en: string }> = {
  excellent: { fr: 'excellente', en: 'excellent' }, good: { fr: 'bonne', en: 'good' }, fair: { fr: 'moyenne', en: 'fair' }, poor: { fr: 'mauvaise', en: 'poor' },
  sand: { fr: 'sable', en: 'sand' }, loamy_sand: { fr: 'sable limoneux', en: 'loamy sand' }, sandy_loam: { fr: 'limon sableux', en: 'sandy loam' }, loam: { fr: 'limon', en: 'loam' }, silt: { fr: 'limon fin pur', en: 'silt' }, silt_loam: { fr: 'limon fin', en: 'silt loam' }, sandy_clay_loam: { fr: 'limon argilo-sableux', en: 'sandy clay loam' }, clay_loam: { fr: 'limon argileux', en: 'clay loam' }, silty_clay_loam: { fr: 'limon argilo-silteux', en: 'silty clay loam' }, sandy_clay: { fr: 'argile sableuse', en: 'sandy clay' }, silty_clay: { fr: 'argile silteuse', en: 'silty clay' }, clay: { fr: 'argile', en: 'clay' },
};
export function valuesHtml(type: string, data: Record<string, any>, flagged: string[] = []): string {
  return (formByType(type)?.fields ?? []).filter((f) => data[f.key] != null).map((f) => {
    const v = data[f.key], o = f.options?.find((x) => x[0] === String(v));
    const text = o ? L(o[1], o[2]) : Array.isArray(v) ? v.map((x) => fmt(x, 3)).join(' ; ') : typeof v === 'number' ? `${fmt(v, 3)}${f.unit ? ' ' + f.unit : ''}` : String(v);
    return `<span class="inline-block mr-3 ${flagged.includes(f.key) ? 'text-amber-800 font-semibold' : ''}"><span class="text-gray-600">${esc(pick(f))}</span> ${esc(text)}</span>`;
  }).join('');
}
export function derivedHtml(d: Record<string, any>): string {
  return Object.entries(d).filter(([k]) => DERIVED[k]).map(([k, v]) => `<span class="inline-block mr-3"><span class="text-gray-600">${esc(pick(DERIVED[k]))}</span> <b>${esc(typeof v === 'number' ? fmt(v, 2) : RATING[v] ? pick(RATING[v]) : v)}${DERIVED[k].unit ? ' ' + DERIVED[k].unit : ''}</b></span>`).join('');
}
