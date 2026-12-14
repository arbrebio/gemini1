export const prerender = false;

/**
 * POST /api/agronomy/satellite-fetch { plot_id, from, to } — finds recent
 * Sentinel-2 images of a plot, calculates NDVI / NDRE / SAVI / NDWI / NDMI for up to 4 new
 * dates per call and stores them.
 */

import type { APIRoute } from 'astro';
import { requireAgronomy, json } from '../../../lib/staff';
import { computeIndices, findScenes } from '../../../lib/agronomy/sentinel';
import { INDEX_KEYS } from '../../../lib/agronomy/indices';
import { polygonArea, type LonLat } from '../../../lib/agronomy/geo';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/, PER_CALL = 4, MIN_CLEAR = 60;

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer']);
  if (!auth.ok) return auth.response;
  const b = await request.json().catch(() => null);
  if (!b || !/^[0-9a-f-]{36}$/i.test(String(b.plot_id)) || !DATE_RE.test(b.from) || !DATE_RE.test(b.to)) return json({ error: 'plot_id, from and to are required' }, 400);
  try {
    const { data: plot, error } = await auth.supabase.from('agro_plots').select('id, boundary').eq('id', b.plot_id).maybeSingle();
    if (error) throw error;
    if (!plot) return json({ error: 'Plot not found' }, 404);
    const ring = plot.boundary as LonLat[] | null;
    if (!ring || ring.length < 3) return json({ error: 'Draw the plot outline on the map first' }, 400);
    if (polygonArea(ring) < 900) return json({ error: 'The plot is too small for 10 m satellite pixels (minimum about 900 m²)' }, 400);

    const [scenes, { data: known, error: e2 }] = await Promise.all([findScenes(ring, b.from, b.to, 70), auth.supabase.from('agro_satellite').select('scene_id, stats').eq('plot_id', plot.id)]);
    if (e2) throw e2;
    // Images calculated before an index was added are calculated again.
    const have = new Set((known ?? []).filter((k) => INDEX_KEYS.every((i) => i in (k.stats ?? {}))).map((k) => k.scene_id)), fresh = scenes.filter((s) => !have.has(s.id));
    const added: string[] = [], cloudy: string[] = [], failed: string[] = [];
    const skip = new Set(Array.isArray(b.skip) ? b.skip.map(String) : []);
    const batch = fresh.filter((s) => !skip.has(s.id)).slice(0, PER_CALL);
    await Promise.all(batch.map(async (s) => {
      try {
        const r = await computeIndices(ring, s);
        if (!r) { failed.push(s.id); return; }
        if (r.clearPct < MIN_CLEAR) { cloudy.push(s.id); return; }
        const { error: e3 } = await auth.supabase.from('agro_satellite').upsert(
          { plot_id: plot.id, scene_id: s.id, acquired_at: s.datetime, clear_pct: r.clearPct, stats: r.stats, grid: r.grid, created_by: auth.userId }, { onConflict: 'plot_id,scene_id' });
        if (e3) throw e3;
        added.push(s.id);
      } catch (e) {
        if (e instanceof Error && e.message === 'PLOT_TOO_LARGE') throw e;
        console.error('[agronomy satellite scene]', s.id, e);
        failed.push(s.id);
      }
    }));
    return json({ found: scenes.length, added, cloudy, failed, remaining: fresh.filter((s) => !skip.has(s.id)).length - batch.length });
  } catch (e) {
    if (e instanceof Error && e.message === 'PLOT_TOO_LARGE') return json({ error: 'This plot is too large: split it into blocks' }, 400);
    console.error('[agronomy satellite]', e);
    return json({ error: 'The satellite service did not answer. Try again later.' }, 502);
  }
};
