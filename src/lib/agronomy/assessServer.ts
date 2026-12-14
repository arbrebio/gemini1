/** Turns field data into the AI request, and the AI answer into checked tasks. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { canCorrect, type Assessment } from './assessment';
import { cropById } from './crops';
import type { Message, Product } from './dosing';
import type { Insight } from './insights';
import { dayNumber, nutrientNeed, setup, STAGES, stageOn, waterNeed } from './planting';
import { dailyProgram, isPesticide, ownRecords, saveProposals, treatmentTask, type Loaded, type TaskRow } from './plantingServer';
import { ELEMENTS } from './uptake';

export interface Check { id: string; day: string; measures: Record<string, number>; notes: string | null; photos: string[] }
const n = (x: number | null | undefined, d = 2) => (x == null ? 'unknown' : String(Number(x.toFixed(d))));

export function fieldData(c: Loaded, check: Check, before: { day: string; measures: Record<string, number>; result: Assessment | null; engineer_view: string | null }[], insights: Insight[]): { text: string; refs: Map<string, Product> } {
  const s = setup(c.cycle, c.plot), day = dayNumber(c.cycle, c.day), w = waterNeed(c, c.day), f = nutrientNeed(c, c.day), recent = ownRecords(c).filter((r) => r.status !== 'rejected' && Date.parse(c.day) - Date.parse(r.recorded_at) < 21 * 86_400_000).slice(-40), lastOf = (t: string) => c.records.filter((r) => r.type === t && r.status !== 'rejected').at(-1);
  const refs = new Map(c.products.filter((p) => p.active_status && isPesticide(p)).slice(0, 80).map((p, i) => [`P${i + 1}`, p]));
  const lines = [
    `Crop: ${cropById(c.cycle.crop)?.en ?? c.cycle.crop}${c.cycle.variety ? `, variety ${c.cycle.variety}` : ''}. Planted on ${c.cycle.planted_on}; today ${c.day} is day ${day} of ${s.length}. Expected stage: ${STAGES[stageOn(s.crop, day)].en}. Planned first harvest: ${c.cycle.plan?.harvest_from ?? 'unknown'}.`,
    `System: ${c.plot.system}; soil: ${c.plot.soil ?? 'unknown'}; irrigation: ${c.plot.irrigation ?? 'unknown'}; area ${n(c.plot.area_m2, 0)} m²; ${s.plants ?? 'unknown number of'} plants; target yield ${n(c.cycle.target_yield)} t/ha.`,
    `Water today: ET0 ${n(w.et0)} mm (${w.et0Source ?? 'none'}), Kc ${n(w.kc)}, crop use ${n(w.etc)} mm, soil deficit ${n(w.deficit)} mm, easily available ${n(w.raw)} mm, calculated dose ${n(w.grossMm)} mm = ${n(w.lPerPlant)} L/plant.`,
    `Nutrients since planting, kg on the plot (planned / applied): ${ELEMENTS.map((e) => `${e.toUpperCase()} ${n(f.planned[e])} / ${n(f.applied[e])}`).join('; ')}. Applied counts recorded inputs only.`,
    `Today's measurements: ${Object.entries(check.measures).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}.`,
    check.notes ? `Agronomist's note or question: ${check.notes}` : '',
    insights.length ? `Automatic alerts: ${insights.map((i) => `${i.en} (${i.detailEn})`).join(' | ')}` : 'Automatic alerts: none.',
    ...(['soil', 'water'] as const).map((t) => { const r = lastOf(t); return `Latest ${t} analysis: ${r ? `${r.recorded_at.slice(0, 10)} ${JSON.stringify({ ...r.data, ...r.derived })}` : 'none'}`; }),
    'Records of the last 3 weeks:', ...(recent.length ? recent.map((r) => `- ${r.recorded_at.slice(0, 10)} ${r.type}: ${JSON.stringify({ ...r.data, ...r.derived })}`) : ['- none']),
    'Previous checks:', ...(before.length ? before.map((b) => `- ${b.day}: ${JSON.stringify(b.measures)}; ${b.engineer_view ? `engineer: ${b.engineer_view}` : b.result ? `state ${b.result.state}, ${b.result.summary}` : 'not assessed'}`) : ['- none']),
    'Registered crop protection products (choose only from these):',
    ...(refs.size ? [...refs].map(([k, p]) => `- ${k}: ${p.name}; ${p.kind}; active ${p.active ?? 'unknown'}; mode of action ${p.moa_group ?? 'unknown'}; targets ${p.targets ?? 'unknown'}; label covers this crop: ${p.crops.includes(c.cycle.crop) ? 'yes' : 'no'}; pre-harvest interval ${p.phi_days ?? 'unknown'} days; sheet checked: ${p.label_checked ? 'yes' : 'no'}; stock ${c.stock.has(p.id) ? `${n(c.stock.get(p.id))} ${p.unit}` : 'unknown'}`) : ['- none registered']),
  ];
  return { text: lines.filter(Boolean).join('\n').replace(/<\/?field_data>/gi, ''), refs };
}

export interface Blocked { product: string; target: string; reasons: Message[] }
/** Quantities and label checks on what the AI chose. */
export function tasksFrom(c: Loaded, check: Check, a: Assessment, refs: Map<string, Product>): { rows: TaskRow[]; blocked: Blocked[] } {
  const ok = canCorrect(a), blocked: Blocked[] = [], rows = dailyProgram(c, ok ? { water: a.water.change_pct, waterReason: a.water.reason, nutrients: a.nutrition, nutrientReason: a.nutrition.reason } : {}).rows;
  for (const t of a.treatments) {
    const p = refs.get(t.product.trim().toUpperCase()), no = (product: string, reasons: Message[]) => blocked.push({ product, target: t.target, reasons });
    if (!p) { no(t.product, [{ fr: 'Produit absent du registre.', en: 'Product not in the register.' }]); continue; }
    if (!ok || !a.causes.some((x) => x.confidence !== 'low')) { no(p.name, [{ fr: 'Cause trop incertaine pour traiter : confirmez-la d’abord.', en: 'Cause too uncertain to treat: confirm it first.' }]); continue; }
    const r = treatmentTask(c, p, { strength: t.strength, target: t.target, reason: t.reason, source: 'ai' });
    if (r.row) rows.push(r.row); else no(p.name, r.errors);
  }
  a.next_steps.forEach((x, i) => rows.push({ key: `action:${check.id}:${i}`, due_on: c.day, kind: 'action', source: 'ai', title: x.action.slice(0, 300), reason: x.why || null, details: { when: x.when }, warnings: [] }));
  return { rows, blocked };
}

export async function applyAssessment(supabase: SupabaseClient, c: Loaded, check: Check, a: Assessment, refs: Map<string, Product>, model: string, userId: string): Promise<unknown> {
  const { rows, blocked } = tasksFrom(c, check, a, refs);
  await saveProposals(supabase, c, rows, ['plan', 'ai'], userId, check.id);
  const { data, error } = await supabase.from('agro_checkins').update({ result: a, blocked, model, status: 'assessed', needs: { water: waterNeed(c, c.day), nutrients: nutrientNeed(c, c.day) }, updated_by: userId }).eq('id', check.id).select().single();
  if (error) throw error;
  return data;
}
