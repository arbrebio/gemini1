/** Measured and calculated variables of the records, and flat tables for Excel, R and Power BI. */
import { L, pick, type App, type Rec } from './core';
import { DERIVED, FORMS, formByType } from '../../lib/agronomy/forms';
import { cropById } from '../../lib/agronomy/crops';
import type { Cell } from '../../lib/agronomy/sheets';

/** "type|key": one numeric variable, e.g. "climate|vpd_kpa". */
export const VARIABLES = FORMS.filter((f) => f.type !== 'sensor').map((f) => {
  const own = f.fields.filter((x) => x.type === 'number' || x.type === 'int').map((x) => ({ id: `${f.type}|${x.key}`, label: pick(x), unit: x.unit ?? '' }));
  const keys = DERIVED_BY_TYPE()[f.type] ?? [];
  return { type: f.type, label: pick(f), vars: [...keys.map((k) => ({ id: `${f.type}|${k}`, label: pick(DERIVED[k]), unit: DERIVED[k].unit })), ...own] };
});
function DERIVED_BY_TYPE(): Record<string, string[]> {
  return { yield: ['yield_t_ha', 'marketable_pct', 'fruit_g'], irrigation: ['depth_mm', 'flow_m3h'], fertigation: ['drain_pct', 'ec_delta'], climate: ['vpd_kpa', 'gdd'], water: ['sar'], uniformity: ['du_pct', 'cu_pct', 'mean_lh'], health: ['incidence_pct'], treatment: ['product_used', 'water_l'], input: ['n_kg_ha', 'p2o5_kg_ha', 'k2o_kg_ha'] };
}
export const variable = (id: string) => { for (const g of VARIABLES) { const v = g.vars.find((x) => x.id === id); if (v) return { ...v, label: `${g.label} · ${v.label}` }; } return null; };
export const valueOf = (r: Rec, id: string): number | null => { const [t, k] = id.split('|'); if (r.type !== t) return null; const v = r.derived[k] ?? r.data[k]; return typeof v === 'number' && Number.isFinite(v) ? v : null; };
export const variableOptions = (selected: string): string => VARIABLES.map((g) => `<optgroup label="${g.label}">${g.vars.map((v) => `<option value="${v.id}" ${v.id === selected ? 'selected' : ''}>${v.label}${v.unit ? ` (${v.unit})` : ''}</option>`).join('')}</optgroup>`).join('');

/** One row per record, one column per variable, raw numbers. */
export function table(app: App, type: string, records: Rec[]): Cell[][] {
  const f = formByType(type)!, keys = DERIVED_BY_TYPE()[type] ?? [], extra = { soil: ['texture'], uniformity: ['rating'] }[type] ?? [];
  const unit = (l: string, u?: string) => (u ? `${l} (${u})` : l);
  return [['id', 'date', L('projet', 'project'), L('parcelle', 'plot'), 'code', L('culture', 'crop'), L('modalité', 'treatment'), L('statut', 'status'), ...f.fields.map((x) => unit(pick(x), x.unit)), ...[...keys, ...extra].map((k) => unit(pick(DERIVED[k]), DERIVED[k].unit)), L('remarques', 'notes')],
    ...records.filter((r) => r.type === type).map((r): Cell[] => { const p = app.plot(r.plot_id); return [r.id, r.recorded_at.slice(0, 16).replace('T', ' '), app.project(r.project_id)?.name, p?.name, p?.code, pick(cropById(app.cycle(r.plot_id, r.recorded_at.slice(0, 10))?.crop)), r.treatment, r.status, ...f.fields.map((x) => { const v = r.data[x.key]; return Array.isArray(v) ? v.join(' ; ') : v; }), ...[...keys, ...extra].map((k) => r.derived[k]), r.notes]; })];
}
