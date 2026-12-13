/** Season totals of one crop cycle from its field records. */
import { yieldGap, type YieldGap } from './production';

export interface SeasonRecord { type: string; plot_id: string; recorded_at: string; status: string; data: Record<string, any>; derived: Record<string, any> }
export interface SeasonCycle { plot_id: string; planted_on: string; ended_on: string | null; target_yield: number | null }
/** How the area was chosen: whole plot, one repeated sample area, or several parts of the plot added up. */
export type Basis = 'plot' | 'sample' | 'parts';

/**
 * Adds up quantities and divides by the right area. Records that all cover
 * the same area (the plot, or one sampling square picked several times) are
 * divided by that area. Records on different areas are treated as parts of
 * the plot and divided by the whole plot.
 */
export function perArea(items: { q: number; area: number | null }[], plotArea: number | null): { perM2: number; basis: Basis } | null {
  if (!items.length) return null;
  const areas = items.map((i) => i.area ?? plotArea), total = items.reduce((s, i) => s + i.q, 0);
  if (areas.some((a) => a == null || !(a > 0))) return null;
  const first = areas[0]!;
  if (areas.every((a) => Math.abs(a! - first) < 1e-6)) return { perM2: total / first, basis: plotArea != null && Math.abs(first - plotArea) > 1e-6 ? 'sample' : 'plot' };
  return plotArea ? { perM2: total / plotArea, basis: 'parts' } : null;
}

export interface Season {
  harvests: number; harvestKg: number; yieldTha: number | null; basis: Basis | null; marketablePct: number | null;
  waterM3: number; waterMm: number | null; /** kg of produce per m³ */ waterProductivity: number | null;
  n: number | null; p2o5: number | null; k2o: number | null; /** kg of produce per kg N */ nitrogenProductivity: number | null;
  gap: YieldGap | null; treatments: number; maxIncidence: number | null;
}
export function seasonSummary(cycle: SeasonCycle, plotArea: number | null, records: SeasonRecord[], today = new Date().toISOString().slice(0, 10)): Season {
  const end = cycle.ended_on ?? today;
  const rs = records.filter((r) => r.plot_id === cycle.plot_id && r.status !== 'rejected' && r.recorded_at.slice(0, 10) >= cycle.planted_on && r.recorded_at.slice(0, 10) <= end);
  const of = (t: string) => rs.filter((r) => r.type === t), sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
  const ys = of('yield'), ws = of('irrigation'), ins = of('input'), known = ys.filter((r) => r.data.marketable_kg != null);
  const y = perArea(ys.map((r) => ({ q: r.data.harvest_kg, area: r.data.area_m2 ?? null })), plotArea), w = perArea(ws.map((r) => ({ q: r.data.volume_m3, area: r.data.area_m2 ?? null })), plotArea);
  const nutrient = (k: string) => { const x = perArea(ins.filter((r) => r.data[k] != null).map((r) => ({ q: (r.data.quantity_kg * r.data[k]) / 100, area: r.data.area_m2 ?? null })), plotArea); return x ? x.perM2 * 10_000 : null; };
  const yieldTha = y ? y.perM2 * 10 : null, waterMm = w ? w.perM2 * 1000 : null, n = nutrient('n_pct'), inc = of('health').map((r) => r.derived.incidence_pct).filter((x) => x != null);
  const sold = sum(known.map((r) => r.data.harvest_kg));
  return {
    harvests: ys.length, harvestKg: sum(ys.map((r) => r.data.harvest_kg)), yieldTha, basis: y?.basis ?? null, marketablePct: sold > 0 ? (100 * sum(known.map((r) => r.data.marketable_kg))) / sold : null,
    waterM3: sum(ws.map((r) => r.data.volume_m3)), waterMm,
    // t/ha × 1000 = kg/ha; mm × 10 = m³/ha.
    waterProductivity: yieldTha != null && waterMm ? (yieldTha * 100) / waterMm : null,
    n, p2o5: nutrient('p2o5_pct'), k2o: nutrient('k2o_pct'), nitrogenProductivity: yieldTha != null && n ? (yieldTha * 1000) / n : null,
    gap: yieldTha != null && cycle.target_yield ? yieldGap(yieldTha, cycle.target_yield) : null,
    treatments: of('treatment').length, maxIncidence: inc.length ? Math.max(...inc) : null,
  };
}
