/** Server side of the nursery: validation of what is saved, loading, and stock use. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { CROPS } from './crops';
import { type Message } from './dosing';
import { photoPaths } from './schemas';
import { inProductUnit, summarize, treatmentAmount, TREATMENT_UNITS, type Input, type Lot, type Observation, type ProductInfo, type Summary, type Transplant, type Treatment } from './nursery';

// ── What the API accepts ──────────────────────────────────────────────────
const text = (max: number) => z.string().trim().max(max).transform((s) => s || null).nullish();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s), 'invalid date');
const optDay = day.nullish().or(z.literal('').transform(() => null));
const uuid = z.guid(), optUuid = uuid.nullish().or(z.literal('').transform(() => null));
const code = (max: number) => z.string().trim().regex(new RegExp(`^[A-Za-z0-9_-]{1,${max}}$`), 'Code: letters, digits, - and _ only').nullish().or(z.literal('').transform(() => null));
const count = z.int().min(0).max(10_000_000);
const clientId = z.string().min(8).max(120).regex(/^[\w:.-]+$/);
export const VIDEO_PATH = /^videos\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(mp4|mov|webm)$/;
export const videoPaths = z.array(z.string().regex(VIDEO_PATH)).max(2);
/** MP4 and MOV start with an "ftyp" box, WebM with the EBML header. */
export function isVideo(b: Uint8Array): boolean {
  if (b.length < 12) return false;
  return String.fromCharCode(...b.subarray(4, 8)) === 'ftyp' || (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3);
}


export const NURSERY = {
  campaign: z.object({
    project_id: uuid, code: code(40), name: text(160), site: text(160), started_on: day, ended_on: optDay,
    status: z.enum(['active', 'closed']).default('active'), notes: text(4000),
  }),
  lot: z.object({
    campaign_id: uuid, code: code(60), crop: z.enum(CROPS.map((c) => c.id) as [string, ...string[]]), variety: z.string().trim().min(1).max(120), sown_on: day,
    seeds_sown: z.int().positive().max(10_000_000), germinated: count.nullish(), germination_counted_on: optDay,
    substrate: text(120), container: text(120), trays: z.number().positive().max(1_000_000).nullish(), seed_origin: text(160), seed_lot: text(80), seed_treatment: text(200),
    seed_cost: z.number().min(0).max(1e12).nullish(), destination: text(160), destination_plot_id: optUuid, target_ready_on: optDay, target_leaves: z.number().positive().max(100).nullish(),
    status: z.enum(['active', 'closed', 'discarded']).default('active'), initial_notes: text(4000), photos: photoPaths.default([]), videos: videoPaths.default([]),
  }),
  observation: z.object({
    client_id: clientId, lot_id: uuid, observed_on: day, alive: count, dead_cumulative: count, affected: count.nullish(), symptoms: text(1000),
    height_cm: z.number().min(0).max(500).nullish(), heights: z.array(z.number().min(0).max(500)).max(200).nullish(), true_leaves: z.number().min(0).max(100).nullish(),
    vigor: z.int().min(1).max(5).nullish(), stem_mm: z.number().positive().max(100).nullish(), root_score: z.int().min(1).max(5).nullish(),
    temp_min: z.number().min(-10).max(60).nullish(), temp_max: z.number().min(-10).max(60).nullish(), rh_pct: z.number().min(0).max(100).nullish(),
    moisture: z.enum(['dry', 'good', 'wet']).nullish().or(z.literal('').transform(() => null)), photos: photoPaths.default([]), videos: videoPaths.default([]), notes: text(4000),
  }),
  input: z.object({
    client_id: clientId, lot_id: uuid, applied_on: day, kind: z.enum(['irrigation', 'fertigation', 'fertilizer', 'other']), water_l: z.number().min(0).max(1_000_000).nullish(),
    fertilizers: z.array(z.object({ name: z.string().trim().min(1).max(120), product_id: optUuid, quantity: z.number().positive().max(10_000_000), unit: z.enum(['g', 'mL']) })).max(6).default([]),
    ph: z.number().min(0).max(14).nullish(), ec: z.number().min(0).max(30).nullish(), method: z.enum(['manual', 'sprinkler', 'drip', 'other']).nullish().or(z.literal('').transform(() => null)), notes: text(4000),
  }),
  treatment: z.object({
    client_id: clientId, code: code(40), lot_id: uuid, treated_on: day, reason: z.enum(['preventive', 'curative', 'other']), target: text(200),
    product_id: optUuid, product_name: z.string().trim().min(1).max(160), active_ingredient: text(300),
    category: z.enum(['fungicide', 'insecticide', 'acaricide', 'bactericide', 'nematicide', 'herbicide', 'other']), dose: z.number().positive().max(1_000_000),
    dose_unit: z.enum(TREATMENT_UNITS as [string, ...string[]]), volume_l: z.number().positive().max(1_000_000).nullish(), method: z.enum(['spray', 'drench', 'other']), operator: text(120), notes: text(4000),
  }),
  transplant: z.object({
    client_id: clientId, lot_id: uuid, transplanted_on: day, plants: z.int().positive().max(10_000_000), plot_id: uuid, cycle_id: optUuid,
    create_cycle: z.boolean().default(false), notes: text(4000),
  }),
};
export type Kind = keyof typeof NURSERY;
export const TABLE: Record<Kind, string> = {
  campaign: 'agro_nursery_campaigns', lot: 'agro_nursery_lots', observation: 'agro_nursery_observations', input: 'agro_nursery_inputs', treatment: 'agro_nursery_treatments', transplant: 'agro_nursery_transplants',
};

// ── Loading ───────────────────────────────────────────────────────────────
/** Reads every row of a query (the database returns at most 1000 at a time). */
export async function all<T>(build: () => any): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build().range(from, from + 999);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data?.length ?? 0) < 1000) return rows;
  }
}
const IN = 150; // ids per request, to keep URLs short
async function byLots<T>(supabase: SupabaseClient, table: string, lotIds: string[], order: string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < lotIds.length; i += IN) out.push(...(await all<T>(() => supabase.from(table).select('*').in('lot_id', lotIds.slice(i, i + IN)).order(order).order('id'))));
  return out;
}
export const PRODUCT_FIELDS = 'id, name, kind, unit, density, price, crops, label_checked, dose_min, dose_max, dose_unit, max_applications, min_interval_days, active, active_status';
export async function loadProducts(supabase: SupabaseClient): Promise<Map<string, ProductInfo & { active: string | null; active_status: boolean }>> {
  const rows = await all<ProductInfo & { active: string | null; active_status: boolean }>(() => supabase.from('agro_products').select(PRODUCT_FIELDS).order('name').order('id'));
  return new Map(rows.map((p) => [p.id, p]));
}
export type LotRow = Lot & Record<string, any>;
export interface LotData { lot: LotRow; observations: (Observation & Record<string, any>)[]; inputs: (Input & Record<string, any>)[]; treatments: (Treatment & Record<string, any>)[]; transplants: (Transplant & Record<string, any>)[] }
/** Lots with all their rows, grouped by lot. */
export async function loadLots(supabase: SupabaseClient, lots: LotRow[]): Promise<LotData[]> {
  const ids = lots.map((l) => l.id);
  const [obs, ins, trs, tps] = await Promise.all([
    byLots<any>(supabase, TABLE.observation, ids, 'observed_on'), byLots<any>(supabase, TABLE.input, ids, 'applied_on'),
    byLots<any>(supabase, TABLE.treatment, ids, 'treated_on'), byLots<any>(supabase, TABLE.transplant, ids, 'transplanted_on'),
  ]);
  const of = <T extends { lot_id: string }>(rows: T[], id: string) => rows.filter((r) => r.lot_id === id);
  return lots.map((lot) => ({ lot, observations: of(obs, lot.id), inputs: of(ins, lot.id), treatments: of(trs, lot.id), transplants: of(tps, lot.id) }));
}
export const summaryOf = (d: LotData, products: Map<string, ProductInfo>, today: string): Summary => summarize(d.lot, d.observations, d.inputs, d.treatments, d.transplants, products, today);

/** Every date and count of the lot's rows must stay possible after the lot itself is edited. */
export function checkLotEdit(lot: LotRow, d: Omit<LotData, 'lot'>): Message[] {
  const errors: Message[] = [];
  const first = [...d.observations.map((o) => o.observed_on), ...d.inputs.map((i) => i.applied_on), ...d.treatments.map((t) => t.treated_on), ...d.transplants.map((t) => t.transplanted_on)].sort()[0];
  if (first && first < lot.sown_on) errors.push({ fr: `Le lot a déjà des données datées du ${first}, avant cette date de semis.`, en: `The lot already has data dated ${first}, before this sowing date.` });
  const limit = lot.germinated ?? lot.seeds_sown;
  for (const o of d.observations) {
    const out = d.transplants.filter((t) => t.transplanted_on < o.observed_on).reduce((a, t) => a + t.plants, 0), n = o.alive + o.dead_cumulative + out;
    if (n > limit) { errors.push({ fr: `L’observation du ${o.observed_on} compte ${n} plants, plus que ${lot.germinated != null ? 'les plants germés' : 'les graines semées'} (${limit}).`, en: `The observation of ${o.observed_on} counts ${n} plants, more than the ${lot.germinated != null ? 'germinated plants' : 'seeds sown'} (${limit}).` }); break; }
  }
  return errors;
}

/**
 * Products used by the nursery, in each product's own unit (kg or L), for
 * the stock of a project. A quantity that cannot be converted (mL of a
 * powder without density) is left out.
 */
export async function nurseryUse(supabase: SupabaseClient, projectId: string, products: Map<string, Pick<ProductInfo, 'unit' | 'density'>>): Promise<Map<string, number>> {
  const use = new Map<string, number>();
  try {
    const lots = await all<{ id: string }>(() => supabase.from(TABLE.lot).select('id').eq('project_id', projectId).order('id'));
    if (!lots.length) return use;
    const ids = lots.map((l) => l.id);
    const [ins, trs] = await Promise.all([byLots<Input>(supabase, TABLE.input, ids, 'applied_on'), byLots<Treatment>(supabase, TABLE.treatment, ids, 'treated_on')]);
    const add = (id: string | null, q: number | null, unit: 'g' | 'mL') => {
      const p = id ? products.get(id) : undefined, x = p && q != null ? inProductUnit(q, unit, p) : null;
      if (id && x != null) use.set(id, (use.get(id) ?? 0) + x);
    };
    for (const i of ins) for (const f of i.fertilizers ?? []) add(f.product_id, f.quantity, f.unit);
    for (const t of trs) { const a = treatmentAmount(t); add(t.product_id, a?.amount ?? null, a?.unit ?? 'mL'); }
  } catch (e: any) {
    // Before the nursery migration the tables do not exist: nothing used.
    if (!['42P01', 'PGRST205'].includes(e?.code)) throw e;
  }
  return use;
}
