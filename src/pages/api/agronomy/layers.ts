export const prerender = false;

/**
 * POST /api/agronomy/layers — a map made from an imported file (yield points,
 * soil zones, drone NDVI…), stored next to the satellite images of the plot so
 * that zoning and prescription work the same way. Sending the same map again
 * replaces it.
 */

import type { APIRoute } from 'astro';
import { createHash } from 'node:crypto';
import { requireAgronomy, json } from '../../../lib/staff';
import { importedLayer, firstIssue } from '../../../lib/agronomy/schemas';
import { indexStats } from '../../../lib/agronomy/indices';

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer']);
  if (!auth.ok) return auth.response;
  const p = importedLayer.safeParse(await request.json().catch(() => null));
  if (!p.success) return json({ error: firstIssue(p.error) }, 400);
  const { plot_id, label, unit, acquired_on, coverage, grid: { values, ...grid } } = p.data, stats = indexStats(values);
  if (!stats) return json({ error: 'This map has no value inside the plot' }, 400);
  try {
    const { data: plot, error: e1 } = await auth.supabase.from('agro_plots').select('id').eq('id', plot_id).maybeSingle();
    if (e1) throw e1;
    if (!plot) return json({ error: 'Plot not found' }, 404);
    const scene_id = `import:${createHash('sha256').update(`${label.toLowerCase()}|${acquired_on}`).digest('hex').slice(0, 24)}`;
    const { data, error } = await auth.supabase.from('agro_satellite').upsert({
      plot_id, scene_id, acquired_at: `${acquired_on}T00:00:00Z`, clear_pct: coverage, created_by: auth.userId,
      stats: { ndvi: null, ndre: null, ndmi: null, custom: { ...stats, label, unit: unit ?? null } }, grid: { ...grid, custom: values },
    }, { onConflict: 'plot_id,scene_id' }).select('id').single();
    if (error) throw error;
    return json({ id: data.id }, 201);
  } catch (e) {
    console.error('[agronomy layers]', e);
    return json({ error: 'Internal server error' }, 500);
  }
};
