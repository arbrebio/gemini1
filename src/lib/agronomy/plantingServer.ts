/** Server side of the planting section: loads a crop cycle, calculates its day, and prepares the tasks. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, checkTreatment, fertilizerMix, labelDose, quantity, type Message, type PastTreatment, type Product, type Strength } from './dosing';
import { nasaDaily, nasaNormals, normalsKey, type NasaDay } from './nasa';
import { BALANCE_DAYS, dayNumber, nutrientNeed, setup, stageOn, waterNeed, type Context, type FieldRecord, type PlanSettings } from './planting';
import { ELEMENTS, type Amounts } from './uptake';
import { nurseryUse } from './nurseryServer';

export interface Cycle { id: string; plot_id: string; crop: string; variety: string | null; planted_on: string; ended_on: string | null; density_m2: number | null; target_yield: number | null; notes: string | null; plan: PlanSettings | null }
export interface Plot { id: string; project_id: string; code: string; name: string; system: string; area_m2: number | null; lat: number | null; lon: number | null; soil: string | null; irrigation: string | null }
export interface Task { id: string; key: string; due_on: string; kind: string; source: string; status: string; title: string; reason: string | null; product_id: string | null; target: string | null; dose: number | null; dose_unit: string | null; spray_l_ha: number | null; quantity: number | null; unit: string | null; details: Record<string, any>; warnings: Message[]; done_on: string | null; done_quantity: number | null; done_notes: string | null; checkin_id: string | null }
export interface Loaded extends Context { cycle: Cycle; plot: Plot; day: string; products: Product[]; stock: Map<string, number>; tasks: Task[]; past: PastTreatment[]; weatherOk: boolean }

/** Reads every row of a query (the database returns at most 1000 at a time). */
async function all<T>(build: () => any): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < 1000) return rows;
  }
}

const cache = new Map<string, { at: number; days: NasaDay[] }>();
async function weather(lat: number, lon: number, from: string, to: string): Promise<NasaDay[]> {
  const key = `${normalsKey(lat, lon)}|${from}|${to}`, hit = cache.get(key);
  if (hit && Date.now() - hit.at < 3 * 3_600_000) return hit.days;
  const { days } = await nasaDaily(lat, lon, from, to, 20_000);
  if (cache.size > 200) cache.clear();
  cache.set(key, { at: Date.now(), days });
  return days;
}

export async function loadCycle(supabase: SupabaseClient, cycleId: string, day: string): Promise<Loaded | null> {
  const { data: cycle, error } = await supabase.from('agro_cycles').select('*').eq('id', cycleId).maybeSingle();
  if (error) throw error;
  if (!cycle) return null;
  const { data: plot, error: pe } = await supabase.from('agro_plots').select('*').eq('id', cycle.plot_id).single();
  if (pe) throw pe;
  const [records, products, moves, used, tasks] = await Promise.all([
    all<FieldRecord>(() => supabase.from('agro_records').select('id, type, plot_id, recorded_at, status, data, derived, notes').eq('plot_id', plot.id).gte('recorded_at', `${addDays(cycle.planted_on, -400)}T00:00:00Z`).lte('recorded_at', `${day}T23:59:59.999Z`).order('recorded_at').order('id')),
    all<Product>(() => supabase.from('agro_products').select('*').order('name').order('id')),
    all<{ product_id: string; quantity: number }>(() => supabase.from('agro_stock').select('product_id, quantity').eq('project_id', plot.project_id).order('id')),
    all<{ product_id: string | null; done_quantity: number | null }>(() => supabase.from('agro_tasks').select('product_id, done_quantity').eq('project_id', plot.project_id).eq('status', 'done').order('id')),
    all<Task>(() => supabase.from('agro_tasks').select('*').eq('cycle_id', cycleId).order('due_on', { ascending: false }).order('id')),
  ]);
  const stock = new Map<string, number>();
  moves.forEach((m) => stock.set(m.product_id, (stock.get(m.product_id) ?? 0) + m.quantity));
  used.forEach((t) => { if (t.product_id && stock.has(t.product_id)) stock.set(t.product_id, stock.get(t.product_id)! - (t.done_quantity ?? 0)); });
  // What the project's nursery used leaves the same stock.
  (await nurseryUse(supabase, plot.project_id, new Map(products.map((p) => [p.id, p])))).forEach((q, id) => { if (stock.has(id)) stock.set(id, stock.get(id)! - q); });

  let days: NasaDay[] = [], weatherOk = true;
  if (plot.lat != null && plot.lon != null) {
    const today = new Date().toISOString().slice(0, 10), to = day < today ? day : today, start = addDays(to, -BALANCE_DAYS - 1), from = cycle.planted_on > start ? cycle.planted_on : start;
    const n = cycle.plan?.normals, [d, m] = await Promise.all([
      from <= to ? weather(plot.lat, plot.lon, from, to).catch(() => null) : [],
      n?.key === normalsKey(plot.lat, plot.lon) ? n : nasaNormals(plot.lat, plot.lon).catch(() => null),
    ]);
    weatherOk = !!d && !!m;
    days = d ?? [];
    if (m !== n) cycle.plan = { ...(cycle.plan ?? {}), normals: m };
    // Kept with the cycle, so the plan stays the same and works when the weather service is down.
    if (m && m !== n) await supabase.from('agro_cycles').update({ plan: cycle.plan }).eq('id', cycleId);
  }
  const groups = new Map(products.map((p) => [p.name.trim().toLowerCase(), p.moa_group]));
  const past = records.filter((r) => r.type === 'treatment' && r.status !== 'rejected' && r.recorded_at.slice(0, 10) >= cycle.planted_on).map((r) => ({ product: String(r.data.product), day: r.recorded_at.slice(0, 10), moa_group: groups.get(String(r.data.product).trim().toLowerCase()) ?? null }));
  return { cycle, plot, records, weather: days, day, products, stock, tasks, past, weatherOk };
}

/** Records of this crop, without those of the crop before it on the plot. Soil and water analyses stay valid. */
export const ownRecords = (c: Loaded): FieldRecord[] => c.records.filter((r) => r.recorded_at.slice(0, 10) >= c.cycle.planted_on || r.type === 'soil' || r.type === 'water');

const f = (x: number, d = 2) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d }).format(x), g = (x: number, d = 2) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: d }).format(x);
const r4 = (x: number) => Number(x.toPrecision(4));
export type TaskRow = Pick<Task, 'key' | 'due_on' | 'kind' | 'source' | 'title' | 'reason' | 'details' | 'warnings'> & Partial<Task>;
export const isPesticide = (p: Product): boolean => ['phyto', 'biocontrol', 'biostimulant'].includes(p.kind);

/** Irrigation and fertilizer of the day, from the plan and the registered products. */
export function dailyProgram(c: Loaded, adjust: { water?: number; waterReason?: string; nutrients?: Partial<Amounts>; nutrientReason?: string } = {}): { rows: TaskRow[]; notes: Message[] } {
  const { day } = c, s = setup(c.cycle, c.plot), rows: TaskRow[] = [], notes: Message[] = [], stage = stageOn(s.crop, dayNumber(c.cycle, day));
  if (stage === 'before' || stage === 'ended' || (c.cycle.ended_on && c.cycle.ended_on < day)) return { rows, notes };
  const w = waterNeed(c, day, adjust.water);
  if (w.status === 'apply' && w.m3 != null) rows.push({
    key: `irrigation:${day}`, due_on: day, kind: 'irrigation', source: 'plan', quantity: r4(w.m3), unit: 'm³', warnings: w.notes, reason: adjust.water ? adjust.waterReason || null : null,
    title: `Arroser : ${f(w.m3)} m³`, details: { title_en: `Irrigate: ${g(w.m3)} m³`, mm: r4(w.grossMm!), l_per_plant: w.lPerPlant == null ? null : r4(w.lPerPlant), minutes: w.minutes == null ? null : Math.round(w.minutes), adjust_pct: adjust.water ?? 0 },
  });

  const n = nutrientNeed(c, day, adjust.nutrients), recent = addDays(day, -s.interval);
  if (n.unrecorded) notes.push({ fr: 'Les apports d’engrais du début de culture ne sont pas enregistrés. Le logiciel ne les rattrape pas, pour éviter un double apport : saisissez-les dans « Saisie terrain ».', en: 'Fertilizer supplied early in the crop is not recorded. The software does not catch it up, to avoid a double supply: enter it in "Field data".' });
  // One supply per interval: the next is due once the last recorded one is that old.
  const due = ELEMENTS.some((e) => n.toApply[e] > 0) && !c.records.some((r) => r.type === 'input' && r.status !== 'rejected' && r.recorded_at.slice(0, 10) > recent);
  // Fertilizer already approved but not yet recorded as done is not proposed twice.
  const waiting = c.tasks.some((t) => t.kind === 'fertilization' && t.status === 'approved' && t.due_on > recent);
  if (due && !waiting) {
    const usable = c.products.filter((p) => p.active_status && ['fertilizer', 'amendment'].includes(p.kind) && (p.unit === 'kg' || p.density)), mix = fertilizerMix(n.toApply, usable);
    if (!usable.length) notes.push({ fr: 'Enregistrez vos engrais (onglet Intrants) pour obtenir les quantités exactes par produit.', en: 'Register your fertilizers (Inputs tab) to get the exact quantity of each product.' });
    else if (!mix.balanced) notes.push({ fr: `Les engrais enregistrés ne couvrent pas tout le besoin : ${short(mix.coverage, 'fr')}.`, en: `The registered fertilizers do not cover the whole need: ${short(mix.coverage, 'en')}.` });
    const chosen = mix.doses.map((d) => ({ ...d, p: usable.find((p) => p.id === d.id)! })), clash = chosen.some((x) => (x.p.cao ?? 0) > 0) && chosen.some((x) => !(x.p.cao! > 0) && ((x.p.p2o5 ?? 0) > 0 || /sul(f|ph)ate/i.test(`${x.p.name} ${x.p.active ?? ''}`)));
    for (const { p, kg } of chosen) {
      const q = p.unit === 'L' ? kg / p.density! : kg, left = c.stock.get(p.id), warnings: Message[] = [];
      if (left != null && left < q) warnings.push({ fr: `Stock insuffisant : ${f(left)} ${p.unit} disponibles.`, en: `Not enough stock: ${g(left)} ${p.unit} available.` });
      if (clash) warnings.push({ fr: 'Calcium et phosphates ou sulfates : deux cuves séparées.', en: 'Calcium and phosphates or sulphates: use two separate tanks.' });
      if (n.capped) warnings.push({ fr: 'Retard d’apport rattrapé en plusieurs fois.', en: 'Late supply is caught up in several steps.' });
      rows.push({ key: `fert:${day}:${p.id}`, due_on: day, kind: 'fertilization', source: 'plan', product_id: p.id, quantity: r4(q), unit: p.unit, warnings, reason: ELEMENTS.some((e) => adjust.nutrients?.[e]) ? adjust.nutrientReason || null : null, title: `${p.name} : ${f(q, 3)} ${p.unit}`, details: { title_en: `${p.name}: ${g(q, 3)} ${p.unit}`, kg: r4(kg), g_per_plant: s.plants ? r4((kg * 1000) / s.plants) : null, days: s.interval, adjust: adjust.nutrients ?? null } });
    }
  }
  return { rows, notes };
}
const short = (c: Record<string, number | null>, l: 'fr' | 'en') => [['n', 'N'], ['p2o5', 'P₂O₅'], ['k2o', 'K₂O']].filter(([e]) => c[e] != null && Math.abs(c[e]! - 1) > 0.1).map(([e, t]) => `${t} ${(l === 'fr' ? f : g)(100 * c[e]!, 0)} %`).join(', ');
/** A treatment with the exact label dose, or the reasons why it is refused. */
export function treatmentTask(c: Loaded, product: Product, o: { strength?: Strength; dose?: number; sprayLHa?: number | null; areaM2?: number | null; target: string; reason: string; source: 'ai' | 'manual' }): { row?: TaskRow; errors: Message[] } {
  const area = o.areaM2 ?? c.plot.area_m2, spray = o.sprayLHa ?? product.spray_l_ha, dose = o.dose ?? labelDose(product, o.strength ?? 'middle');
  if (!area) return { errors: [{ fr: 'Surface de la parcelle absente.', en: 'Plot area missing.' }] };
  const check = checkTreatment({ product, crop: c.cycle.crop, day: c.day, dose: dose ?? NaN, sprayLHa: spray, areaM2: area, harvestFrom: c.cycle.plan?.harvest_from ?? null, past: c.past, stock: c.stock.get(product.id) ?? null });
  if (check.errors.length || dose == null) return { errors: check.errors };
  const q = quantity(dose, product.dose_unit!, area, spray, c.cycle.plan?.sprayer_l ?? null)!;
  return {
    errors: [],
    row: {
      key: `treat:${c.day}:${product.id}`, due_on: c.day, kind: 'treatment', source: o.source, product_id: product.id, target: o.target, dose: r4(dose), dose_unit: product.dose_unit, spray_l_ha: spray, quantity: r4(q.total), unit: product.unit, reason: o.reason || null, warnings: check.warnings,
      title: `${product.name} : ${f(q.total, 3)} ${product.unit}`, details: { title_en: `${product.name}: ${g(q.total, 3)} ${product.unit}`, area_m2: area, per_ha: r4(q.perHa), water_l: q.waterL == null ? null : r4(q.waterL), per_tank: q.perTank == null ? null : r4(q.perTank), tanks: q.tanks, phi_days: product.phi_days, reentry_h: product.reentry_h },
    },
  };
}

/** Writes proposals. Tasks already approved, done or skipped are never touched; older proposals of the same source are replaced. */
export async function saveProposals(supabase: SupabaseClient, c: Loaded, rows: TaskRow[], sources: string[], userId: string, checkinId: string | null = null): Promise<void> {
  const kept = new Set(c.tasks.filter((t) => t.status !== 'proposed').map((t) => t.key)), fresh = rows.filter((r) => !kept.has(r.key));
  const open = () => supabase.from('agro_tasks').delete().eq('cycle_id', c.cycle.id).eq('due_on', c.day).eq('status', 'proposed');
  for (const q of [sources.length ? open().in('source', sources) : null, fresh.length ? open().in('key', fresh.map((r) => r.key)) : null]) {
    const error = q ? (await q).error : null;
    if (error) throw error;
  }
  if (!fresh.length) return;
  const base = { project_id: c.plot.project_id, plot_id: c.plot.id, cycle_id: c.cycle.id, checkin_id: checkinId, created_by: userId, updated_by: userId };
  const { error: e } = await supabase.from('agro_tasks').upsert(fresh.map((r) => ({ ...base, product_id: null, target: null, dose: null, dose_unit: null, spray_l_ha: null, quantity: null, unit: null, ...r })), { onConflict: 'cycle_id,key', ignoreDuplicates: true });
  if (e) throw e;
}
