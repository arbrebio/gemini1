import { describe, expect, it } from 'vitest';
import { addDays, checkTreatment, fertilizerMix, labelDose, quantity, type Product } from '../agronomy/dosing';
import { cropUptake, uptakeCurve, UPTAKE, uptakeShare } from '../agronomy/uptake';
import { dayNumber, nutrientNeed, seasonPlan, setup, stageOn, waterNeed, type Context, type FieldRecord } from '../agronomy/planting';
import { dailyProgram, treatmentTask, type Loaded } from '../agronomy/plantingServer';
import { assessmentSchema, type Assessment } from '../agronomy/assessment';
import { tasksFrom } from '../agronomy/assessServer';
import { planSettings, SCHEMAS } from '../agronomy/schemas';

const product = (o: Partial<Product> = {}): Product => ({ id: 'a', name: 'Fongi', kind: 'phyto', unit: 'kg', density: null, n: null, p2o5: null, k2o: null, cao: null, mgo: null, active: 'x', moa_group: 'M03', registration: null, crops: ['tomato'], targets: null, dose_min: 1, dose_max: 2, dose_unit: 'kg/ha', spray_l_ha: 400, phi_days: 7, reentry_h: 24, max_applications: 2, min_interval_days: 7, price: null, label_checked: true, active_status: true, notes: null, ...o });
const normals = { key: '6.80,-5.30', et0: Array(12).fill(5), rain: Array(12).fill(0), years: '2021-2025' };
const ctx = (o: { records?: FieldRecord[]; plot?: object; plan?: object; cycle?: object } = {}): Context => ({
  cycle: { crop: 'tomato', planted_on: '2026-03-01', ended_on: null, density_m2: 2, target_yield: 50, plan: { normals, emitter_lh: 2, emitters_per_plant: 1, water_ec: 0, ...o.plan }, ...o.cycle },
  plot: { system: 'open_field', area_m2: 10_000, lat: 6.8, lon: -5.3, soil: 'loam', irrigation: 'drip', ...o.plot }, records: o.records ?? [], weather: [],
});
const rec = (type: string, day: string, data: object, derived: object = {}): FieldRecord => ({ type, recorded_at: `${day}T08:00:00Z`, status: 'valid', data, derived });

describe('nutrient uptake', () => {
  it('uses the published points and interpolates between them', () => {
    expect(cropUptake('pepper', 100)).toEqual({ n: 384, p2o5: 101, k2o: 585, cao: 244, mgo: 81 });
    expect(cropUptake('cucumber', 60)!.n).toBeCloseTo(191.5, 6);
    expect(cropUptake('maize', 4.75)!.k2o).toBeCloseTo(117.5, 6);
    expect(cropUptake('tomato', 50)!).toMatchObject({ n: 140, p2o5: 65, cao: null });
    expect(cropUptake('other', 10)).toBeNull();
  });
  it('spreads the whole need over the season, never backwards', () => {
    for (const id of Object.keys(UPTAKE)) {
      expect(uptakeCurve(id).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      let last = 0;
      for (let d = 1; d <= 145; d++) { const x = uptakeShare(id, [30, 40, 45, 30], d); expect(x).toBeGreaterThanOrEqual(last); last = x; }
      expect(last).toBeCloseTo(1, 9);
    }
  });
});

describe('water need', () => {
  it('replaces ET0 × Kc with efficiency, and converts to plants and minutes', () => {
    const w = waterNeed(ctx(), '2026-03-01'); // day 1: Kc 0.6, ET0 5 → 3 mm net, 3.333 gross
    expect(w.etc).toBeCloseTo(3, 9); expect(w.grossMm).toBeCloseTo(3 / 0.9, 9); expect(w.m3).toBeCloseTo(33.333, 2);
    expect(w.lPerPlant).toBeCloseTo(33333.33 / 20000, 4); expect(w.minutes).toBeCloseTo(50, 1);
  });
  it('carries over the soil deficit when irrigation is recorded', () => {
    const r = [rec('irrigation', '2026-03-01', { volume_m3: 10 }, { depth_mm: 1 })], w = waterNeed(ctx({ records: r }), '2026-03-02');
    expect(w.deficit).toBeCloseTo(3 - 0.9, 9); expect(w.netMm).toBeCloseTo(5.1, 9);
  });
  it('never asks a drip system for more than the available water in one day', () => {
    const w = waterNeed(ctx({ records: [rec('irrigation', '2026-03-02', { volume_m3: 1 }, { depth_mm: 0.1 })] }), '2026-03-20');
    expect(w.deficit!).toBeGreaterThan(w.raw!); expect(w.netMm).toBeCloseTo(Math.max(w.raw!, w.etc!), 9);
  });
  it('waits with sprinklers until the threshold, then refills', () => {
    const r = [rec('irrigation', '2026-03-01', { volume_m3: 50 }, { depth_mm: 5 })], c = ctx({ records: r, plot: { irrigation: 'sprinkler' } });
    expect(waterNeed(c, '2026-03-02').status).toBe('wait'); expect(waterNeed(c, '2026-03-10').status).toBe('apply');
  });
  it('counts rain outdoors but not in a greenhouse', () => {
    const r = [rec('irrigation', '2026-03-01', { volume_m3: 1 }, { depth_mm: 0.1 }), rec('climate', '2026-03-02', { rain_mm: 60 })];
    expect(waterNeed(ctx({ records: r }), '2026-03-03').deficit).toBe(0);
    expect(waterNeed(ctx({ records: r, plot: { system: 'greenhouse' } }), '2026-03-03').deficit!).toBeGreaterThan(3);
  });
  it('adds the drain in soilless crops and deducts what was given today', () => {
    expect(waterNeed(ctx({ plot: { system: 'soilless', soil: null }, plan: { greenhouse_factor: 1, drain_pct: 25 } }), '2026-03-01').grossMm).toBeCloseTo(3 / 0.9 / 0.75, 9);
    expect(waterNeed(ctx({ records: [rec('irrigation', '2026-03-01', { volume_m3: 50 }, { depth_mm: 10 })] }), '2026-03-01').status).toBe('wait');
  });
  it('deducts the first irrigation ever recorded, whatever the soil and system', () => {
    for (const plot of [{}, { soil: null }, { system: 'soilless', soil: null }]) {
      const need = waterNeed(ctx({ plot }), '2026-04-10'), done = (mm: number) => waterNeed(ctx({ plot, records: [rec('irrigation', '2026-04-10', { volume_m3: mm * 10 }, { depth_mm: mm })] }), '2026-04-10');
      expect(need.status).toBe('apply'); expect(done(Number(need.grossMm!.toPrecision(4)))).toMatchObject({ status: 'wait', m3: 0 });
      expect(done(need.grossMm! / 2).m3).toBeCloseTo(need.m3! / 2, 6);
    }
    const extra = waterNeed(ctx(), '2026-04-10', 10).grossMm!;
    expect(waterNeed(ctx({ records: [rec('irrigation', '2026-04-10', { volume_m3: 1 }, { depth_mm: extra })] }), '2026-04-10', 10).status).toBe('wait');
  });
  it('does not take the weeks before the first record for a drought', () => {
    const before = waterNeed(ctx(), '2026-04-10'), next = waterNeed(ctx({ records: [rec('irrigation', '2026-04-10', { volume_m3: 1 }, { depth_mm: before.grossMm! })] }), '2026-04-11');
    expect(next.deficit).toBeCloseTo(0, 6); expect(next.netMm).toBeCloseTo(next.etc!, 6); expect(next.notes.some((n) => n.en.includes('first recorded irrigation'))).toBe(true);
  });
  it('gives nothing before planting, after the cycle, or without weather', () => {
    expect(waterNeed(ctx(), '2026-02-20').status).toBe('unknown'); expect(waterNeed(ctx(), '2026-12-20').status).toBe('unknown');
    expect(waterNeed(ctx({ plan: { normals: null } }), '2026-03-05').m3).toBeNull();
  });
});

describe('nutrients and plan', () => {
  it('sums exactly to the season need', () => {
    const c = ctx(), s = setup(c.cycle, c.plot), rows = seasonPlan(c), weeks = seasonPlan(c, 'week');
    expect(s.rates.n).toBeCloseTo(140 / 0.83, 6);
    for (const p of [rows, weeks]) { expect(p.reduce((a, r) => a + r.kg.n!, 0)).toBeCloseTo(s.rates.n!, 6); expect(p.reduce((a, r) => a + r.days, 0)).toBe(145); }
    expect(weeks.reduce((a, r) => a + r.m3!, 0)).toBeCloseTo(rows.reduce((a, r) => a + r.m3!, 0), 6);
    expect(rows[0].from).toBe('2026-03-01'); expect(rows[3].to).toBe(addDays('2026-03-01', 144));
  });
  it('covers the interval, deducts what was applied and caps a late supply', () => {
    const c = ctx(), s = setup(c.cycle, c.plot), first = nutrientNeed(c, '2026-03-01');
    expect(first.toApply.n).toBeCloseTo(s.rates.n! * 0.08 * 7 / 30, 6); expect(first.capped).toBe(false);
    const given = nutrientNeed(ctx({ records: [rec('input', '2026-03-01', { quantity_kg: 100, n_pct: 10 })] }), '2026-03-02');
    expect(given.applied.n).toBe(10); expect(given.toApply.n).toBe(0);
    const late = nutrientNeed(ctx({ records: [rec('input', '2026-03-01', { quantity_kg: 1, n_pct: 10 })] }), '2026-04-20');
    expect(late.capped).toBe(true); expect(late.gPerPlant.n! * 20_000 / 1000).toBeCloseTo(late.today.n!, 9);
  });
  it('does not catch up supplies that were never recorded', () => {
    const none = nutrientNeed(ctx(), '2026-04-20'), one = nutrientNeed(ctx({ records: [rec('input', '2026-04-20', { quantity_kg: 100, n_pct: 50 })] }), '2026-04-21'), perDay = none.today.n!;
    expect(none.unrecorded).toBe(true); expect(none.capped).toBe(false); expect(none.toApply.n).toBeCloseTo(perDay * 7, 1);
    expect(one.unrecorded).toBe(true); expect(one.toApply.n).toBe(0);
    expect(nutrientNeed({ ...ctx(), cycle: { ...ctx().cycle, density_m2: null } }, '2026-03-03').gPerPlant.n).toBeNull();
  });
  it('uses the figures entered by the engineer, and lists what is missing', () => {
    const s = setup({ ...ctx().cycle, target_yield: null, plan: { need_kg_ha: { n: 100 }, credit_kg_ha: { n: 20 }, use_pct: { n: 50 } } }, ctx().plot);
    expect(s.rates.n).toBe(160); expect(s.rates.k2o).toBeNull();
    expect(setup({ ...ctx().cycle, target_yield: null, density_m2: null, plan: null }, { ...ctx().plot, area_m2: null }).missing.filter((m) => m.required).map((m) => m.key)).toEqual(['area', 'plants', 'target_yield']);
  });
  it('restarts the yearly need of trees', () => {
    const c = ctx({ cycle: { crop: 'oil_palm', planted_on: '2020-01-01', target_yield: 20 } });
    expect(nutrientNeed(c, '2026-06-01').today.n!).toBeGreaterThan(0); expect(seasonPlan(c, 'stage', '2026-06-01')[0].from >= '2025-12-01').toBe(true);
    expect(waterNeed(c, '2026-06-01').m3!).toBeGreaterThan(0);
  });
  it('names the stages', () => { const s = setup(ctx().cycle, ctx().plot); expect([0, 1, 30, 31, 71, 116, 146].map((d) => stageOn(s.crop, d))).toEqual(['before', 'initial', 'initial', 'development', 'mid', 'late', 'ended']); expect(dayNumber(ctx().cycle, '2026-03-01')).toBe(1); });
});

describe('doses', () => {
  it('converts every label unit', () => {
    expect(quantity(2, 'kg/ha', 5000, 400, 16)).toMatchObject({ total: 1, waterL: 200, perTank: 0.08, tanks: 13 });
    expect(quantity(250, 'mL/ha', 20_000, null)!.total).toBeCloseTo(0.5, 12);
    expect(quantity(200, 'g/hL', 10_000, 500)!.total).toBeCloseTo(1, 12);
    expect(quantity(200, 'g/hL', 10_000, null)).toBeNull();
    expect(quantity(1, 'L/ha', 100, 300, 16)).toMatchObject({ waterL: 3, perTank: 0.01, tanks: 1 });
    expect([labelDose(product(), 'low'), labelDose(product(), 'middle'), labelDose(product(), 'high'), labelDose(product({ dose_min: null }), 'low')]).toEqual([1, 1.5, 2, 2]);
  });
  const base = { crop: 'tomato', day: '2026-04-10', dose: 1.5, sprayLHa: 400, areaM2: 10_000, harvestFrom: null, past: [], stock: null };
  it('accepts a treatment that follows the label', () => expect(checkTreatment({ product: product(), ...base }).errors).toEqual([]));
  it.each([
    ['crop', { crop: 'maize' }, {}], ['too much', { dose: 2.1 }, {}], ['too little', { dose: 0.5 }, {}], ['unchecked label', {}, { label_checked: false }], ['no interval', {}, { phi_days: null }], ['no dose', {}, { dose_min: null, dose_max: null }],
    ['harvest too soon', { harvestFrom: '2026-04-15' }, {}], ['too many', { past: [{ product: 'fongi', day: '2026-03-01', moa_group: 'M03' }, { product: 'Fongi ', day: '2026-03-15', moa_group: 'M03' }] }, {}], ['too close', { past: [{ product: 'Fongi', day: '2026-04-05', moa_group: 'M03' }] }, {}], ['unit', {}, { unit: 'L' as const }], ['withdrawn', {}, { active_status: false }],
  ])('refuses: %s', (_, i, p) => expect(checkTreatment({ product: product(p), ...base, ...i }).errors.length).toBeGreaterThan(0));
  it('warns about stock, rotation and re-entry', () => expect(checkTreatment({ product: product(), ...base, stock: 1, past: [{ product: 'Autre', day: '2026-04-01', moa_group: 'm03' }] }).warnings).toHaveLength(4));
  it('always recalls the pre-harvest interval, and flags recent products of unknown mode of action', () => {
    const w = checkTreatment({ product: product({ reentry_h: null }), ...base, past: [{ product: 'Inconnu', day: '2026-04-08', moa_group: null }] }).warnings.map((m) => m.en);
    expect(w).toEqual(['No harvest before 2026-04-17.', expect.stringContaining('Unknown mode of action for "Inconnu"')]);
  });
  it('finds a fertilizer mix', () => {
    const kno3 = { id: 'k', n: 13, p2o5: null, k2o: 46, cao: null, mgo: null }, map = { id: 'm', n: 12, p2o5: 61, k2o: null, cao: null, mgo: null }, urea = { id: 'u', n: 46, p2o5: null, k2o: null, cao: null, mgo: null };
    const r = fertilizerMix({ n: 10, p2o5: 6.1, k2o: 9.2, cao: 0, mgo: 0 }, [kno3, map, urea]), kg = Object.fromEntries(r.doses.map((d) => [d.id, d.kg]));
    expect(kg.k).toBeCloseTo(20, 4); expect(kg.m).toBeCloseTo(10, 4); expect(kg.u).toBeCloseTo((10 - 2.6 - 1.2) / 0.46, 3); expect(r.balanced).toBe(true);
    expect(fertilizerMix({ n: 10, p2o5: 5, k2o: 5, cao: 0, mgo: 0 }, [urea]).balanced).toBe(false); expect(fertilizerMix({ n: 1, p2o5: 0, k2o: 0, cao: 0, mgo: 0 }, []).doses).toEqual([]);
  });
});

describe('tasks from the AI answer', () => {
  const loaded = (products: Product[] = []): Loaded => ({ ...ctx(), cycle: { ...ctx().cycle, id: 'c', plot_id: 'p', variety: null, notes: null }, plot: { ...ctx().plot, id: 'p', project_id: 'j', code: 'A', name: 'A' }, day: '2026-04-10', products, stock: new Map(), tasks: [], past: [], weatherOk: true });
  const answer = (o: object = {}): Assessment => assessmentSchema.parse({ photo_quality: 'good', is_plant: true, state: 'moderate', growth: 'on_track', summary: 'ok', causes: [{ name: 'Alternariose', category: 'fungal', confidence: 'medium' }], urgency: 'today', water: { change_pct: 10, reason: 'chaud' }, nutrition: { n: 0, p2o5: 0, k2o: 90, cao: 0, mgo: 0, reason: 'K' }, treatments: [{ product: 'P1', target: 'Alternariose', strength: 'high', reason: 'x' }], next_steps: [{ when: 'today', action: 'Enlever les feuilles', why: 'y' }], ...o });
  const check = { id: 'k', day: '2026-04-10', measures: {}, notes: null, photos: [] }, refs = new Map([['P1', product()]]);
  it('limits corrections and calculates the treatment', () => {
    const a = answer(), { rows, blocked } = tasksFrom(loaded(), check, a, refs), t = rows.find((r) => r.kind === 'treatment')!, w = rows.find((r) => r.kind === 'irrigation')!;
    expect(a.nutrition.k2o).toBe(30); expect(blocked).toEqual([]); expect(t).toMatchObject({ dose: 2, quantity: 2, unit: 'kg' }); expect(w.quantity! / waterNeed(loaded(), '2026-04-10').m3!).toBeCloseTo(1.1, 3); expect(rows.at(-1)!.kind).toBe('action');
  });
  it('blocks unknown products, weak evidence, unreadable photos and label conflicts', () => {
    const n = (a: Assessment, r = refs) => { const x = tasksFrom(loaded(), check, a, r); expect(x.rows.some((t) => t.kind === 'treatment')).toBe(false); return x; };
    n(answer({ treatments: [{ product: 'P9', target: 'x', strength: 'low' }] })); n(answer({ causes: [{ name: 'x', category: 'fungal', confidence: 'low' }] })); n(answer(), new Map([['P1', product({ crops: ['maize'] })]]));
    const bad = n(answer({ photo_quality: 'insufficient', state: 'unknown' })); expect(bad.rows.find((r) => r.kind === 'irrigation')!.details.adjust_pct).toBe(0);
  });
  it('proposes registered fertilizers once per interval', () => {
    const npk = product({ id: 'f', name: 'NPK', kind: 'fertilizer', n: 15, p2o5: 15, k2o: 15 }), c = loaded([npk]);
    expect(dailyProgram(c).rows.filter((r) => r.kind === 'fertilization')).toHaveLength(1);
    c.records = [rec('input', '2026-04-08', { quantity_kg: 5, n_pct: 15 })]; expect(dailyProgram(c).rows.some((r) => r.kind === 'fertilization')).toBe(false);
    expect(dailyProgram(loaded()).notes.map((n) => n.en)).toEqual([expect.stringContaining('early in the crop'), expect.stringContaining('Register your fertilizers')]);
  });
  it('refuses a manual overdose', () => expect(treatmentTask(loaded(), product(), { dose: 5, target: 'x', reason: '', source: 'manual' }).row).toBeUndefined());
});

describe('validation', () => {
  it('checks plans and products', () => {
    expect(planSettings.safeParse({ plant_count: 1.5 }).success).toBe(false); expect(planSettings.safeParse({ stages: [30, 40, 45, 0], need_kg_ha: { n: 120 } }).success).toBe(true);
    expect(SCHEMAS.products.safeParse({ name: 'x', kind: 'phyto', unit: 'kg', crops: ['nope'] }).success).toBe(false);
  });
});
