export const prerender = false;

/**
 * POST /api/agronomy/daily { client_id, cycle_id, day, photos, measures, notes } → saves the daily plant check.
 * PUT  /api/agronomy/daily { id, status: confirmed|corrected, engineer_view } → the engineer's review.
 * The check is saved before any AI analysis, so a photo is never lost.
 */

import type { APIRoute } from 'astro';
import { z } from 'zod';
import { requireAgronomy, json } from '../../../lib/staff';
import { firstIssue, photoPaths } from '../../../lib/agronomy/schemas';
import { loadPlots, prepareRecord } from '../../../lib/agronomy/records';
import { plantingError, readDay, readId, todayIso } from '../../../lib/agronomy/plantingApi';

const n = (max: number) => z.number().min(0).max(max).nullish();
const input = z.object({
  client_id: z.string().min(8).max(120).regex(/^[\w:.-]+$/), cycle_id: z.guid(), day: z.string(), photos: photoPaths.max(4).default([]), notes: z.string().trim().max(2000).nullish(),
  measures: z.object({ height_cm: n(4000), stem_mm: n(2000), leaves: n(1000), fruits: n(10_000), inspected: z.int().min(1).max(1e6).nullish(), affected: z.int().min(0).max(1e6).nullish() })
    .refine((m) => m.affected == null || (m.inspected != null && m.affected <= m.inspected), 'More affected plants than inspected').default({}),
});

export const POST: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer', 'collector']);
  if (!auth.ok) return auth.response;
  const p = input.safeParse(await request.json().catch(() => null));
  if (!p.success) return json({ error: firstIssue(p.error) }, 400);
  const d = p.data, m = Object.fromEntries(Object.entries(d.measures).filter(([, v]) => v != null)) as Record<string, number>;
  if (!readDay(d.day) || d.day > todayIso()) return json({ error: 'Date is in the future' }, 400);
  if (!d.photos.length && !d.notes && !Object.keys(m).length) return json({ error: 'Add a photo, a measurement or a note' }, 400);
  try {
    const { data: cycle, error } = await auth.supabase.from('agro_cycles').select('id, plot_id, planted_on').eq('id', d.cycle_id).maybeSingle();
    if (error) throw error;
    if (!cycle) return json({ error: 'Not found' }, 404);
    const plot = (await loadPlots(auth.supabase, [cycle.plot_id])).get(cycle.plot_id)!;
    const row = { client_id: d.client_id, project_id: plot.project_id, plot_id: plot.id, cycle_id: cycle.id, day: d.day, photos: d.photos, measures: m, notes: d.notes || null, created_by: auth.userId, updated_by: auth.userId };
    const saved = await auth.supabase.from('agro_checkins').upsert(row, { onConflict: 'client_id', ignoreDuplicates: true }).select();
    if (saved.error) throw saved.error;
    // Measurements also feed the field records, so that they appear in the analyses and exports.
    const at = `${d.day}T${d.day === todayIso() ? new Date().toISOString().slice(11, 19) : '12:00:00'}Z`, base = { plot_id: plot.id, recorded_at: at, photos: [], source: 'manual' as const };
    const growth = { height_cm: m.height_cm, stem_mm: m.stem_mm, leaves: m.leaves };
    const records = [
      ...(Object.values(growth).some((v) => v != null) ? [prepareRecord({ ...base, client_id: `check-growth-${d.client_id}`.slice(0, 120), type: 'growth', data: growth }, plot, auth.userId)] : []),
      ...(m.affected != null ? [prepareRecord({ ...base, client_id: `check-health-${d.client_id}`.slice(0, 120), type: 'health', data: { category: m.affected ? 'physiological' : 'none', agent: m.affected ? 'Contrôle journalier, cause à confirmer' : undefined, inspected: m.inspected, affected: m.affected } }, plot, auth.userId)] : []),
    ].flatMap((r) => (r.row ? [r.row] : []));
    if (records.length) { const { error: e } = await auth.supabase.from('agro_records').upsert(records, { onConflict: 'client_id', ignoreDuplicates: true }); if (e) throw e; }
    const { data: out, error: e2 } = await auth.supabase.from('agro_checkins').select('*').eq('client_id', d.client_id).single();
    if (e2) throw e2;
    return json({ row: out }, 201);
  } catch (e) { return plantingError(e, 'daily POST'); }
};

export const PUT: APIRoute = async ({ request }) => {
  const auth = await requireAgronomy(request, ['data_engineer']);
  if (!auth.ok) return auth.response;
  const b = await request.json().catch(() => null), id = readId(b?.id), view = String(b?.engineer_view ?? '').trim().slice(0, 4000);
  if (!id || !['confirmed', 'corrected'].includes(b.status)) return json({ error: 'status is not valid' }, 400);
  if (b.status === 'corrected' && !view) return json({ error: 'Enter your own assessment' }, 400);
  try {
    const { data, error } = await auth.supabase.from('agro_checkins').update({ status: b.status, engineer_view: view || null, reviewed_by: auth.userId, reviewed_at: new Date().toISOString(), updated_by: auth.userId }).eq('id', id).select().maybeSingle();
    if (error) throw error;
    return data ? json({ row: data }) : json({ error: 'Not found' }, 404);
  } catch (e) { return plantingError(e, 'daily PUT'); }
};
