/** Server-side preparation of field records: shared by manual entry, offline sync and imports. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { validateRecord, type Issue } from './forms';
import type { RecordInput } from './schemas';

export interface PlotInfo { id: string; project_id: string; area_m2: number | null; cycles: { id: string; crop: string; planted_on: string; ended_on: string | null; density_m2: number | null }[] }

export async function loadPlots(supabase: SupabaseClient, ids: string[]): Promise<Map<string, PlotInfo>> {
  const { data, error } = await supabase.from('agro_plots')
    .select('id, project_id, area_m2, cycles:agro_cycles(id, crop, planted_on, ended_on, density_m2)').in('id', [...new Set(ids)]);
  if (error) throw error;
  return new Map((data as PlotInfo[]).map((p) => [p.id, p]));
}

/** The crop cycle running on a given day (the latest one if several overlap). */
export function cycleOn(plot: PlotInfo, iso: string) {
  const d = iso.slice(0, 10);
  return plot.cycles.filter((c) => c.planted_on <= d && (!c.ended_on || c.ended_on >= d)).sort((a, b) => (a.planted_on < b.planted_on ? 1 : -1))[0] ?? null;
}

export function prepareRecord(r: RecordInput, plot: PlotInfo | undefined, userId: string, now = Date.now()): { row?: Record<string, unknown>; errors: Issue[] } {
  if (!plot) return { errors: [{ field: 'plot', fr: 'Parcelle inconnue', en: 'Unknown plot' }] };
  const at = Date.parse(r.recorded_at);
  if (at > now + 36 * 3_600_000) return { errors: [{ field: 'date', fr: 'Date dans le futur', en: 'Date is in the future' }] };
  if (at < Date.UTC(1990, 0, 1)) return { errors: [{ field: 'date', fr: 'Date trop ancienne', en: 'Date is too old' }] };
  const cycle = cycleOn(plot, r.recorded_at);
  const v = validateRecord(r.type, r.data as Record<string, any>, { area_m2: plot.area_m2, density: cycle?.density_m2, crop: cycle?.crop });
  if (v.errors.length) return { errors: v.errors };
  return {
    errors: [],
    row: {
      client_id: r.client_id, type: r.type, project_id: plot.project_id, plot_id: plot.id, cycle_id: cycle?.id ?? null, recorded_at: new Date(at).toISOString(),
      treatment: r.treatment ?? null, data: v.values, derived: v.derived, flags: v.flags, photos: r.photos, notes: r.notes ?? null, source: r.source, created_by: userId, updated_by: userId,
    },
  };
}

/**
 * Re-links and recalculates a plot's records after its area, project or crop
 * cycles changed, so no calculated value is ever left on an old basis.
 */
export async function recalculatePlot(supabase: SupabaseClient, plotId: string, userId: string): Promise<number> {
  const plot = (await loadPlots(supabase, [plotId])).get(plotId);
  if (!plot) return 0;
  let changed = 0;
  for (let from = 0; ; from += 500) {
    const { data, error } = await supabase.from('agro_records').select('*').eq('plot_id', plotId).order('id').range(from, from + 499);
    if (error) throw error;
    const updates = (data ?? []).flatMap((r) => {
      const cycle = cycleOn(plot, r.recorded_at);
      const v = validateRecord(r.type, r.data, { area_m2: plot.area_m2, density: cycle?.density_m2, crop: cycle?.crop });
      const derived = v.errors.length ? r.derived : v.derived;
      const same = (cycle?.id ?? null) === r.cycle_id && plot.project_id === r.project_id && sameValues(derived, r.derived);
      return same ? [] : [{ ...r, cycle_id: cycle?.id ?? null, project_id: plot.project_id, derived, updated_by: userId }];
    });
    if (updates.length) {
      const { error: e } = await supabase.from('agro_records').upsert(updates);
      if (e) throw e;
      changed += updates.length;
    }
    if ((data?.length ?? 0) < 500) return changed;
  }
}

/** Compares two flat objects whatever their key order (Postgres reorders JSON keys). */
export function sameValues(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
}
