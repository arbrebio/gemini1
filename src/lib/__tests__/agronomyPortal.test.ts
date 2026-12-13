import { describe, expect, it } from 'vitest';
import { findInsights, harvestFrom, type InsightRecord } from '../agronomy/insights';
import { perArea, seasonSummary, type SeasonRecord } from '../agronomy/season';
import { recordInput, SCHEMAS } from '../agronomy/schemas';

const now = Date.parse('2026-12-13T12:00:00Z'), plot = { id: 'a', name: 'A', system: 'soilless', area_m2: 1000 }, cycle = { plot_id: 'a', crop: 'tomato', planted_on: '2026-10-01', ended_on: null, target_yield: 100 };
const rec = (type: string, day: string, data: object, derived: object = {}, status = 'valid'): InsightRecord & SeasonRecord => ({ type, plot_id: 'a', recorded_at: `${day}T08:00:00+00:00`, data, derived, status });

describe('insights', () => {
  const run = (records: InsightRecord[], p = plot) => findInsights({ plots: [p], cycles: [cycle], records, now }).map((x) => x.en);
  it('counts the pre-harvest interval from the treatment day', () => {
    expect(harvestFrom('2026-12-10T23:00:00Z', 7)).toBe('2026-12-17');
    expect(run([rec('treatment', '2026-12-10', { product: 'X', phi_days: 3 })])).toEqual([]);
    expect(run([rec('treatment', '2026-12-10', { product: 'X', phi_days: 4 })])).toEqual(['No harvest before 2026-12-14']);
  });
  it('keeps the longest interval when a later treatment has a shorter one', () => {
    expect(run([rec('treatment', '2026-12-12', { product: 'B', phi_days: 1 }), rec('treatment', '2026-12-01', { product: 'A', phi_days: 21 })])[0]).toBe('No harvest before 2026-12-22');
  });
  it('flags a harvest made inside an interval', () => {
    const t = rec('treatment', '2026-11-20', { product: 'X', phi_days: 7 });
    expect(run([t, rec('yield', '2026-11-26', { harvest_kg: 5 })]).some((x) => x.startsWith('Harvest on 2026-11-26'))).toBe(true);
    expect(run([t, rec('yield', '2026-11-27', { harvest_kg: 5 })]).some((x) => x.startsWith('Harvest on'))).toBe(false);
  });
  it('uses drain limits only for soilless plots and ignores rejected records', () => {
    const f = rec('fertigation', '2026-12-12', { ph_in: 5.8 }, { drain_pct: 8, ec_delta: 2 });
    expect(run([f])).toEqual(['Drain too low: 8%', 'Salt build-up: drain EC +2 mS/cm']);
    expect(run([f], { ...plot, system: 'greenhouse' })).toEqual(['Salt build-up: drain EC +2 mS/cm']);
    expect(run([{ ...f, status: 'rejected' }])).toEqual(['No data for 14 days']);
  });
});

describe('season totals', () => {
  it('chooses the right area', () => {
    expect(perArea([{ q: 500, area: null }, { q: 300, area: null }], 1000)).toEqual({ perM2: 0.8, basis: 'plot' });
    expect(perArea([{ q: 20, area: 10 }, { q: 30, area: 10 }], 1000)).toEqual({ perM2: 5, basis: 'sample' });
    expect(perArea([{ q: 400, area: 600 }, { q: 300, area: 400 }], 1000)).toEqual({ perM2: 0.7, basis: 'parts' });
    expect(perArea([{ q: 1, area: null }], null)).toBeNull();
  });
  it('calculates yield, water and nitrogen productivity with the units right', () => {
    const s = seasonSummary(cycle, 1000, [rec('yield', '2026-12-01', { harvest_kg: 3000, marketable_kg: 2700 }), rec('yield', '2026-12-08', { harvest_kg: 2000 }), rec('yield', '2026-09-01', { harvest_kg: 9999 }), rec('yield', '2026-12-09', { harvest_kg: 9999 }, {}, 'rejected'), rec('irrigation', '2026-11-01', { volume_m3: 250 }), rec('input', '2026-11-01', { quantity_kg: 100, n_pct: 20 })], '2026-12-13');
    expect(s.yieldTha).toBeCloseTo(50, 9);      // 5000 kg on 1000 m²
    expect(s.waterMm).toBeCloseTo(250, 9);
    expect(s.waterProductivity).toBeCloseTo(20, 9); // 5000 kg / 250 m³
    expect(s.n).toBeCloseTo(200, 9);            // 20 kg N on 0.1 ha
    expect(s.nitrogenProductivity).toBeCloseTo(250, 9); // 5000 kg / 20 kg
    expect(s.marketablePct).toBeCloseTo(90, 9); // only harvests that were sorted
    expect(s.gap!.gap).toBeCloseTo(50, 9);
  });
});

describe('server validation', () => {
  const ok = { client_id: 'web:12345678', type: 'yield', plot_id: '3f2b8c1e-1111-4222-8333-444455556666', recorded_at: '2026-12-13T08:00:00.000Z', data: { harvest_kg: '12,5' } };
  it('accepts what the form sends and refuses bad ids, dates and photo paths', () => {
    expect(recordInput.safeParse(ok).success).toBe(true);
    expect(recordInput.safeParse({ ...ok, plot_id: 'x' }).success).toBe(false);
    expect(recordInput.safeParse({ ...ok, recorded_at: '2026-13-40' }).success).toBe(false);
    expect(recordInput.safeParse({ ...ok, photos: ['../secret.jpg'] }).success).toBe(false);
  });
  it('accepts the values the dialogs send for empty fields', () => {
    expect(SCHEMAS.projects.safeParse({ name: 'P', country: 'CI', status: 'active', client_name: null, location: null, start_date: null, end_date: null, objective: null, admin_project_id: null }).success).toBe(true);
    expect(SCHEMAS.plots.safeParse({ project_id: ok.plot_id, code: 'S1', name: 'S1', system: 'soilless', area_m2: null, soil: null, irrigation: null, notes: null }).success).toBe(true);
    expect(SCHEMAS.cycles.safeParse({ plot_id: ok.plot_id, crop: 'tomato', variety: null, planted_on: '2026-10-01', ended_on: null, density_m2: null, target_yield: null, notes: null }).success).toBe(true);
    expect(SCHEMAS.cycles.safeParse({ plot_id: ok.plot_id, crop: 'tomato', planted_on: '2026-02-30' }).success).toBe(false);
  });
  it('refuses a plot outline that crosses itself', () => {
    const p = { project_id: ok.plot_id, code: 'S1', name: 'S1' };
    expect(SCHEMAS.plots.safeParse({ ...p, boundary: [[0, 0], [1, 1], [1, 0], [0, 1]] }).success).toBe(false);
    expect(SCHEMAS.plots.safeParse({ ...p, boundary: [[0, 0], [1, 0], [1, 1], [0, 1]] }).success).toBe(true);
  });
});
