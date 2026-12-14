/** Server-side validation of everything the agronomy API stores. */
import { z } from 'zod';
import { CROPS } from './crops';
import { DOSE_UNITS } from './dosing';
import { selfIntersects, type LonLat } from './geo';

const text = (max: number) => z.string().trim().max(max).transform((s) => s || null).nullish();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s), 'invalid date');
const optDay = day.nullish().or(z.literal('').transform(() => null));
const uuid = z.guid();
const optUuid = uuid.nullish().or(z.literal('').transform(() => null));
const positive = (max: number) => z.number().positive().max(max).nullish();

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
const boundary = z.array(lonLat).min(3).max(2000).refine((r) => !selfIntersects(r as LonLat[]), 'The plot outline crosses itself').nullish();

export const PHOTO_PATH = /^photos\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;
export const photoPaths = z.array(z.string().regex(PHOTO_PATH)).max(6);

const shape = z.object({
  layer: z.string().max(40), name: z.string().max(80), kind: z.enum(['polygon', 'line', 'point']),
  coords: z.array(lonLat).min(1).max(2000), props: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).optional(),
});

const amount = z.number().min(0).max(20_000).nullish(), five = z.object({ n: amount, p2o5: amount, k2o: amount, cao: amount, mgo: amount }).partial();
const percent = z.number().min(1).max(100).nullish(), days = z.int().min(0).max(2000);
/** Settings of the planting plan (see planting.ts). */
export const planSettings = z.object({
  plant_count: z.int().positive().max(1e8).nullish(), row_spacing_m: positive(100), plant_spacing_m: positive(100),
  stages: z.tuple([days, days, days, days]).refine((s) => s[0] > 0 && s[1] > 0 && s[2] > 0, 'The first three stages need at least one day').nullish(), harvest_from: optDay,
  efficiency_pct: z.number().min(20).max(100).nullish(), greenhouse_factor: z.number().min(0.2).max(1.5).nullish(), emitter_lh: positive(500), emitters_per_plant: positive(100),
  water_ec: z.number().min(0).max(60).nullish(), drain_pct: z.number().min(0).max(80).nullish(), fert_interval_days: z.int().min(1).max(120).nullish(), sprayer_l: positive(20_000),
  need_kg_ha: five.nullish(), credit_kg_ha: five.nullish(), use_pct: z.object({ n: percent, p2o5: percent, k2o: percent, cao: percent, mgo: percent }).partial().nullish(),
});
const share = z.number().min(0).max(100).nullish();

export const SCHEMAS = {
  projects: z.object({
    name: z.string().trim().min(1).max(160), client_name: text(160), country: z.string().trim().min(2).max(60).default('CI'), location: text(200),
    status: z.enum(['planned', 'active', 'paused', 'completed']).default('active'), start_date: optDay, end_date: optDay, objective: text(4000), admin_project_id: optUuid,
  }),
  plots: z.object({
    project_id: uuid, code: z.string().trim().regex(/^[A-Za-z0-9_-]{1,24}$/, 'Code: letters, digits, - and _ only'), name: z.string().trim().min(1).max(120),
    system: z.enum(['open_field', 'greenhouse', 'soilless']).default('open_field'), area_m2: positive(1e9), boundary,
    lat: z.number().min(-90).max(90).nullish(), lon: z.number().min(-180).max(180).nullish(), soil: text(40),
    irrigation: z.enum(['drip', 'sprinkler', 'micro', 'pivot', 'surface', 'none']).nullish(), notes: text(4000),
  }),
  cycles: z.object({
    plot_id: uuid, crop: z.enum(CROPS.map((c) => c.id) as [string, ...string[]]), variety: text(120), planted_on: day, ended_on: optDay,
    density_m2: positive(5000), target_yield: positive(2000), notes: text(4000), plan: planSettings.nullish(),
  }),
  designs: z.object({
    project_id: uuid, plot_id: optUuid, name: z.string().trim().min(1).max(160),
    inputs: z.record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean(), z.null()])).default({}),
    shapes: z.array(shape).max(500).default([]), status: z.enum(['draft', 'approved']).default('draft'),
  }),
  recommendations: z.object({
    project_id: uuid, plot_id: optUuid, category: z.enum(['irrigation', 'nutrition', 'climate', 'health', 'yield', 'other']), priority: z.enum(['low', 'medium', 'high']).default('medium'),
    title: z.string().trim().min(1).max(200), body: text(6000), status: z.enum(['open', 'in_progress', 'done', 'dismissed']).default('open'), due_on: optDay, outcome: text(4000),
  }),
  products: z.object({
    name: z.string().trim().min(1).max(160), kind: z.enum(['fertilizer', 'phyto', 'biocontrol', 'biostimulant', 'amendment', 'other']), unit: z.enum(['kg', 'L']), density: z.number().min(0.3).max(3).nullish(),
    n: share, p2o5: share, k2o: share, cao: share, mgo: share, active: text(300), moa_group: text(40), registration: text(80),
    crops: z.array(z.enum(CROPS.map((c) => c.id) as [string, ...string[]])).max(40).default([]), targets: text(600),
    dose_min: positive(100_000), dose_max: positive(100_000), dose_unit: z.enum(DOSE_UNITS).nullish(), spray_l_ha: positive(10_000),
    phi_days: z.int().min(0).max(365).nullish(), reentry_h: z.number().min(0).max(720).nullish(), max_applications: z.int().min(1).max(50).nullish(), min_interval_days: z.int().min(0).max(365).nullish(),
    price: z.number().min(0).max(1e9).nullish(), label_checked: z.boolean().default(false), active_status: z.boolean().default(true), notes: text(4000),
  }),
  stock: z.object({
    product_id: uuid, project_id: uuid, moved_on: day, quantity: z.number().min(-1e7).max(1e7).refine((n) => n !== 0, 'The quantity cannot be zero'), reason: z.enum(['purchase', 'transfer', 'loss', 'correction']),
    unit_price: z.number().min(0).max(1e9).nullish(), lot: text(80), expires_on: optDay, supplier: text(160), notes: text(1000),
  }),
};

/** Map calculated in the browser from an imported file. Statistics are recalculated by the server. */
export const importedLayer = z.object({
  plot_id: uuid, label: z.string().trim().min(1).max(80), unit: text(20), acquired_on: day, coverage: z.number().min(0).max(100),
  grid: z.object({
    zone: z.int().min(1).max(60), north: z.boolean(), x0: z.number().min(-1e7).max(1e7), y0: z.number().min(-1e7).max(2e7), pixel: z.number().min(0.01).max(10_000),
    cols: z.int().min(1).max(5000), rows: z.int().min(1).max(5000), values: z.array(z.number().nullable()).min(1).max(12_000),
  }).refine((g) => g.values.length === g.cols * g.rows, 'The grid is incomplete'),
});
export const fileInput = z.object({ project_id: uuid, name: z.string().trim().min(1).max(200), size_bytes: z.int().min(1).max(50 * 1024 * 1024), summary: text(400) });

/** Shape of a record before the protocol check (see forms.ts). */
export const recordInput = z.object({
  client_id: z.string().min(8).max(120).regex(/^[\w:.-]+$/), type: z.string().max(40), plot_id: uuid,
  recorded_at: z.iso.datetime({ offset: true }), treatment: text(60), data: z.record(z.string().max(40), z.unknown()),
  photos: photoPaths.default([]), notes: text(4000), source: z.enum(['manual', 'import', 'kobo']).default('manual'),
});
export type RecordInput = z.infer<typeof recordInput>;

export const firstIssue = (e: z.ZodError): string => {
  const i = e.issues[0];
  return i ? `${i.path.join('.')}${i.path.length ? ': ' : ''}${i.message}` : 'Invalid data';
};
